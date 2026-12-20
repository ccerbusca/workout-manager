import type { SQLiteDatabase } from 'expo-sqlite';
import { newId, now } from '../lib/id';
import { fromLocalIso, toLocalIso } from '../lib/backup';
import type {
  BackupExercise,
  BackupFile,
  BackupWorkout,
  Equipment,
  Exercise,
  ExerciseSetup,
  ExerciseUsage,
  ImportResult,
  SetHistoryRow,
  TrainedExercise,
  LoadType,
  MuscleGroup,
  ExerciseSessionStats,
  Routine,
  RoutineExercise,
  Workout,
  WorkoutExercise,
  WorkoutSet,
  WorkoutSummary,
} from './types';
import { unitForEquipment } from '../lib/load';

/*
 * All database access lives here. Screens never write SQL directly,
 * which keeps one place to change when a server sync layer is added.
 */

// ───────────────────────── Seed ─────────────────────────

// Seeded into an empty database only. The first 13 date from the original seed (migration v6
// regroups those on databases seeded before v5; "Biceps Curl" there is the old name of
// "Dumbbell Curl"). Most of the rest come from the user's workout history, under their proper
// names, so importing imports/workout-history-corrected.json after a fresh install merges into
// these by name. Ten more are popular lifts that filled gaps (no fly, hammer curl, glutes, abs...).
// Each has its equipment (which sets the starting unit: machines start in kg) and, where you
// train one side at a time, `true` (reps per side). Bar weights are left for the user to set.
const DEFAULT_EXERCISES: [string, string[], Equipment, boolean?][] = [
  // Push
  ['Bench Press', ['Chest', 'Shoulders', 'Triceps'], 'barbell'],
  ['Dumbbell Bench Press', ['Chest', 'Shoulders', 'Triceps'], 'dumbbells'],
  ['Incline Bench Press', ['Chest', 'Shoulders', 'Triceps'], 'barbell'],
  ['Incline Dumbbell Press', ['Chest', 'Shoulders', 'Triceps'], 'dumbbells'],
  ['Cable Flyes', ['Chest'], 'machine'],
  ['Dips', ['Chest', 'Shoulders', 'Triceps'], 'bodyweight'],
  ['Overhead Press', ['Shoulders', 'Triceps'], 'barbell'],
  ['Shoulder Press', ['Shoulders', 'Triceps'], 'machine'],
  ['Dumbbell Shoulder Press', ['Shoulders', 'Triceps'], 'dumbbells'],
  ['Lateral Raises', ['Shoulders'], 'dumbbells'],
  ['Seated Lateral Raises', ['Shoulders'], 'dumbbells'],
  ['Rear Delt Flyes', ['Shoulders', 'Upper back'], 'machine'],
  ['Triceps Pushdowns', ['Triceps'], 'machine'],
  ['Overhead Triceps Extensions', ['Triceps'], 'dumbbell'],
  ['Dumbbell Skull Crushers', ['Triceps'], 'dumbbells'],
  // Pull
  ['Pull-ups', ['Lats', 'Biceps'], 'bodyweight'],
  ['Chin-ups', ['Lats', 'Biceps'], 'bodyweight'],
  ['Lat Pulldowns', ['Lats', 'Biceps'], 'machine'],
  ['Underhand Lat Pulldowns', ['Lats', 'Biceps'], 'machine'],
  ['Barbell Rows', ['Upper back', 'Lats', 'Biceps'], 'barbell'],
  ['Underhand Barbell Rows', ['Upper back', 'Lats', 'Biceps'], 'barbell'],
  ['Dumbbell Rows', ['Upper back', 'Lats', 'Biceps'], 'dumbbells', true],
  ['Seated Cable Rows', ['Upper back', 'Lats', 'Biceps'], 'machine'],
  ['Chest-Supported Rows', ['Upper back', 'Lats', 'Biceps'], 'dumbbells'],
  ['Kroc Rows', ['Upper back', 'Lats', 'Biceps', 'Traps'], 'dumbbells', true],
  ['Face Pulls', ['Shoulders', 'Upper back', 'Traps'], 'machine'],
  ['Dumbbell Shrugs', ['Traps'], 'dumbbells'],
  ['Dumbbell Curls', ['Biceps'], 'dumbbells'],
  ['Barbell Curls', ['Biceps'], 'barbell'],
  ['Hammer Curls', ['Biceps', 'Forearms'], 'dumbbells'],
  ['Preacher Curls', ['Biceps'], 'dumbbells', true],
  ['Preacher Hammer Curls', ['Biceps', 'Forearms'], 'dumbbells', true],
  ['Bayesian Cable Curls', ['Biceps'], 'machine', true],
  ['Reverse Curls', ['Forearms', 'Biceps'], 'fixed_barbell'],
  // Legs
  ['Squats', ['Quads', 'Glutes'], 'barbell'],
  ['Leg Press', ['Quads', 'Glutes'], 'machine'],
  ['Bulgarian Split Squats', ['Quads', 'Glutes'], 'dumbbells', true],
  ['Hip Thrusts', ['Glutes', 'Hamstrings'], 'barbell'],
  ['Leg Extensions', ['Quads'], 'machine'],
  ['Romanian Deadlifts', ['Hamstrings', 'Glutes', 'Lower back'], 'barbell'],
  ['Deadlifts', ['Hamstrings', 'Glutes', 'Lower back', 'Upper back'], 'barbell'],
  ['Leg Curls', ['Hamstrings'], 'machine'],
  ['Calf Raises', ['Calves'], 'machine'],
  // Core
  ['Hanging Leg Raises', ['Abs'], 'bodyweight'],
];

export async function seedIfEmpty(db: SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM exercises');
  if ((row?.n ?? 0) > 0) return;
  const t = now();
  await db.withTransactionAsync(async () => {
    for (const [name, groups, equipment, unilateral] of DEFAULT_EXERCISES) {
      const groupIds: string[] = [];
      for (const g of groups) groupIds.push(await findOrInsertMuscleGroup(db, g, t));
      await insertExercise(db, name, groupIds, t, { equipment, unilateral: unilateral ? 1 : 0, bar_weight: null });
    }
  });
}

// ───────────────────────── Muscle groups ─────────────────────────

/** The shared list offered in the muscle-group dropdown. */
export function listMuscleGroups(db: SQLiteDatabase): Promise<MuscleGroup[]> {
  return db.getAllAsync<MuscleGroup>(
    `SELECT id, name FROM muscle_groups WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE`,
  );
}

/** Adds a group to the shared list, or returns the existing one with the same name (any case). */
export async function createMuscleGroup(db: SQLiteDatabase, name: string): Promise<MuscleGroup> {
  const id = await findOrInsertMuscleGroup(db, name, now());
  return { id, name: (await db.getFirstAsync<{ name: string }>('SELECT name FROM muscle_groups WHERE id = ?', id))!.name };
}

async function findOrInsertMuscleGroup(db: SQLiteDatabase, name: string, t: number): Promise<string> {
  const existing = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM muscle_groups WHERE lower(name) = lower(?) AND deleted_at IS NULL',
    name.trim(),
  );
  if (existing) return existing.id;
  const id = newId();
  await db.runAsync(
    'INSERT INTO muscle_groups (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)',
    id, name.trim(), t, t,
  );
  return id;
}

/** Every (exercise, group) link, for grouping the Exercises tab. */
export function listExerciseMuscleGroupLinks(
  db: SQLiteDatabase,
): Promise<{ exercise_id: string; muscle_group_id: string; name: string }[]> {
  return db.getAllAsync(
    `SELECT emg.exercise_id, mg.id AS muscle_group_id, mg.name
     FROM exercise_muscle_groups emg
     JOIN muscle_groups mg ON mg.id = emg.muscle_group_id AND mg.deleted_at IS NULL
     WHERE emg.deleted_at IS NULL`,
  );
}

/**
 * SQL expression for an exercise's groups as one display label ("Chest, Shoulders"), or NULL.
 * Needs the exercises table aliased as `e`.
 */
const MUSCLE_GROUPS_LABEL = `(
  SELECT group_concat(name, ', ') FROM (
    SELECT mg.name FROM exercise_muscle_groups emg
    JOIN muscle_groups mg ON mg.id = emg.muscle_group_id AND mg.deleted_at IS NULL
    WHERE emg.exercise_id = e.id AND emg.deleted_at IS NULL
    ORDER BY mg.name COLLATE NOCASE
  )
)`;

// ───────────────────────── Exercises ─────────────────────────

/** The setup columns of exercises aliased `e` (v10). */
const EX_SETUP = 'e.equipment, e.unilateral, e.bar_weight';

/** A set's v10 setup columns (as-typed defaults for older sets are NULL / 0). */
const SET_SETUP = 'equipment, bar_weight, per_side';

const NO_SETUP: ExerciseSetup = { equipment: null, unilateral: 0, bar_weight: null };

/**
 * Every exercise with its usage, for the exercise picker: most recently done first, then most
 * done, then never-done ones by name (same order as the Progress dropdown, plus untrained ones).
 */
export function listExercisesWithUsage(db: SQLiteDatabase): Promise<ExerciseUsage[]> {
  return db.getAllAsync<ExerciseUsage>(
    `SELECT e.id, e.name, ${MUSCLE_GROUPS_LABEL} AS muscle_groups, e.load_type, ${EX_SETUP},
            COUNT(DISTINCT w.id) AS session_count, MAX(w.started_at) AS last_at
     FROM exercises e
     LEFT JOIN workout_sets s ON s.exercise_id = e.id AND s.deleted_at IS NULL
     LEFT JOIN workouts w ON w.id = s.workout_id AND w.deleted_at IS NULL
     WHERE e.deleted_at IS NULL
     GROUP BY e.id
     ORDER BY last_at IS NULL, last_at DESC, session_count DESC, e.name COLLATE NOCASE`,
  );
}

export function listExercises(db: SQLiteDatabase): Promise<Exercise[]> {
  return db.getAllAsync<Exercise>(
    `SELECT e.id, e.name, ${MUSCLE_GROUPS_LABEL} AS muscle_groups, e.load_type, ${EX_SETUP} FROM exercises e
     WHERE e.deleted_at IS NULL
     ORDER BY e.name COLLATE NOCASE`,
  );
}

export async function createExercise(
  db: SQLiteDatabase,
  name: string,
  muscleGroupIds: string[],
  setup: ExerciseSetup = NO_SETUP,
): Promise<string> {
  let id = '';
  await db.withTransactionAsync(async () => {
    id = await insertExercise(db, name, muscleGroupIds, now(), setup);
  });
  return id;
}

async function insertExercise(
  db: SQLiteDatabase,
  name: string,
  muscleGroupIds: string[],
  t: number,
  setup: ExerciseSetup = NO_SETUP,
  loadType?: LoadType,
): Promise<string> {
  // The unit follows the equipment (kg for bars and dumbbells, bodyweight, kg/level for machines);
  // an exercise without equipment starts in kg and keeps the KG | LVL | BW switch.
  // muscle_group (the pre-v5 text column) is left NULL; groups live in exercise_muscle_groups.
  const id = newId();
  await db.runAsync(
    `INSERT INTO exercises (id, name, load_type, equipment, unilateral, bar_weight, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id, name.trim(), loadType ?? unitForEquipment(setup.equipment, 'weight'), setup.equipment, setup.unilateral ? 1 : 0,
    setup.equipment === 'barbell' ? setup.bar_weight : null, t, t,
  );
  for (const groupId of new Set(muscleGroupIds)) {
    await db.runAsync(
      'INSERT INTO exercise_muscle_groups (id, exercise_id, muscle_group_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      newId(), id, groupId, t, t,
    );
  }
  return id;
}

export function getExercise(
  db: SQLiteDatabase,
  id: string,
): Promise<({ id: string; name: string; load_type: LoadType } & ExerciseSetup) | null> {
  return db.getFirstAsync('SELECT id, name, load_type, equipment, unilateral, bar_weight FROM exercises WHERE id = ?', id);
}

/** Whether an exercise has any logged sets (the edit form asks about applying a new setup to them). */
export async function exerciseHasSets(db: SQLiteDatabase, exerciseId: string): Promise<boolean> {
  return (await db.getFirstAsync('SELECT 1 FROM workout_sets WHERE exercise_id = ? AND deleted_at IS NULL LIMIT 1', exerciseId)) != null;
}

export async function getExerciseName(db: SQLiteDatabase, id: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ name: string }>('SELECT name FROM exercises WHERE id = ?', id);
  return row?.name ?? null;
}

/** IDs of the groups an exercise currently belongs to (for the edit form). */
export async function getExerciseMuscleGroupIds(db: SQLiteDatabase, exerciseId: string): Promise<string[]> {
  const rows = await db.getAllAsync<{ muscle_group_id: string }>(
    'SELECT muscle_group_id FROM exercise_muscle_groups WHERE exercise_id = ? AND deleted_at IS NULL',
    exerciseId,
  );
  return rows.map((r) => r.muscle_group_id);
}

/** Writes an exercise's setup (and the unit it implies); see setExerciseSetup. Runs inside the caller's transaction. */
async function writeSetup(
  db: SQLiteDatabase,
  id: string,
  setup: ExerciseSetup,
  t: number,
  applyToLoggedSets: boolean,
  unit?: LoadType,
): Promise<void> {
  const cur = await db.getFirstAsync<{ load_type: LoadType }>('SELECT load_type FROM exercises WHERE id = ?', id);
  const barWeight = setup.equipment === 'barbell' ? setup.bar_weight : null;
  await db.runAsync(
    'UPDATE exercises SET equipment = ?, unilateral = ?, bar_weight = ?, load_type = ?, updated_at = ? WHERE id = ?',
    setup.equipment, setup.unilateral ? 1 : 0, barWeight, unitForEquipment(setup.equipment, unit ?? cur?.load_type ?? 'weight'), t, id,
  );
  if (applyToLoggedSets) {
    await db.runAsync(
      `UPDATE workout_sets SET equipment = ?, bar_weight = ?, per_side = ?, updated_at = ?
       WHERE exercise_id = ? AND deleted_at IS NULL`,
      setup.equipment, barWeight, setup.unilateral ? 1 : 0, t, id,
    );
  }
}

/**
 * Saves just the setup of an exercise (the logging screen's settings panel), leaving its name and
 * muscle groups alone. `unit` picks kg or level for machines (or any unit when equipment isn't set);
 * for other equipment the unit follows the equipment. Logged sets keep their setup unless
 * `applyToLoggedSets`. Set units are never changed.
 */
export async function setExerciseSetup(
  db: SQLiteDatabase,
  id: string,
  setup: ExerciseSetup,
  unit: LoadType,
  applyToLoggedSets = false,
): Promise<void> {
  await db.withTransactionAsync(async () => {
    await writeSetup(db, id, setup, now(), applyToLoggedSets, unit);
  });
}

/**
 * Saves the edit form. The setup sets the unit too (unitForEquipment; a machine keeps kg or level).
 * Logged sets keep the setup they were logged with, unless `applyToLoggedSets`: then every set of
 * the exercise takes the new equipment, bar weight and per-side flag (e.g. to fix imported history).
 * Set units are never changed.
 */
export async function updateExercise(
  db: SQLiteDatabase,
  id: string,
  name: string,
  muscleGroupIds: string[],
  setup?: ExerciseSetup,
  applyToLoggedSets = false,
): Promise<void> {
  const t = now();
  const wanted = new Set(muscleGroupIds);
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE exercises SET name = ?, updated_at = ? WHERE id = ?', name.trim(), t, id);
    if (setup) await writeSetup(db, id, setup, t, applyToLoggedSets);
    const links = await db.getAllAsync<{ id: string; muscle_group_id: string }>(
      'SELECT id, muscle_group_id FROM exercise_muscle_groups WHERE exercise_id = ? AND deleted_at IS NULL',
      id,
    );
    // Soft-delete links that were unticked, add the newly ticked ones, leave the rest untouched
    for (const l of links) {
      if (wanted.has(l.muscle_group_id)) wanted.delete(l.muscle_group_id);
      else await db.runAsync('UPDATE exercise_muscle_groups SET deleted_at = ?, updated_at = ? WHERE id = ?', t, t, l.id);
    }
    for (const groupId of wanted) {
      await db.runAsync(
        'INSERT INTO exercise_muscle_groups (id, exercise_id, muscle_group_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        newId(), id, groupId, t, t,
      );
    }
  });
}

/** Switch the unit new sets are logged in (kg or level). Existing sets keep their own unit. */
export async function setExerciseLoadType(db: SQLiteDatabase, id: string, loadType: LoadType): Promise<void> {
  await db.runAsync('UPDATE exercises SET load_type = ?, updated_at = ? WHERE id = ?', loadType, now(), id);
}

/** Soft delete: logged history keeps pointing at the exercise. */
export async function deleteExercise(db: SQLiteDatabase, id: string): Promise<void> {
  const t = now();
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE exercises SET deleted_at = ?, updated_at = ? WHERE id = ?', t, t, id);
    await db.runAsync(
      'UPDATE routine_exercises SET deleted_at = ?, updated_at = ? WHERE exercise_id = ? AND deleted_at IS NULL',
      t, t, id,
    );
  });
}

// ───────────────────────── Routines ─────────────────────────

export function listRoutines(db: SQLiteDatabase): Promise<Routine[]> {
  return db.getAllAsync<Routine>(
    `SELECT r.id, r.name,
            (SELECT COUNT(*) FROM routine_exercises re
             WHERE re.routine_id = r.id AND re.deleted_at IS NULL) AS exercise_count
     FROM routines r
     WHERE r.deleted_at IS NULL
     ORDER BY r.position, r.name COLLATE NOCASE`,
  );
}

/** Next free routine position: new routines go to the end of the list. */
async function nextRoutinePosition(db: SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ p: number | null }>('SELECT MAX(position) AS p FROM routines WHERE deleted_at IS NULL');
  return (row?.p ?? -1) + 1;
}

/** Saves a new routine order (drag and drop on the Train tab): position = index in `orderedIds`. */
export async function reorderRoutines(db: SQLiteDatabase, orderedIds: string[]): Promise<void> {
  const t = now();
  await db.withTransactionAsync(async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.runAsync(
        'UPDATE routines SET position = ?, updated_at = ? WHERE id = ? AND position <> ?',
        i, t, orderedIds[i], i,
      );
    }
  });
}

export function getRoutine(db: SQLiteDatabase, id: string): Promise<{ id: string; name: string } | null> {
  return db.getFirstAsync('SELECT id, name FROM routines WHERE id = ?', id);
}

export async function createRoutine(db: SQLiteDatabase, name: string): Promise<string> {
  const id = newId();
  const t = now();
  await db.runAsync(
    'INSERT INTO routines (id, name, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    id, name.trim(), await nextRoutinePosition(db), t, t,
  );
  return id;
}

export async function renameRoutine(db: SQLiteDatabase, id: string, name: string): Promise<void> {
  await db.runAsync('UPDATE routines SET name = ?, updated_at = ? WHERE id = ?', name.trim(), now(), id);
}

export async function deleteRoutine(db: SQLiteDatabase, id: string): Promise<void> {
  const t = now();
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE routines SET deleted_at = ?, updated_at = ? WHERE id = ?', t, t, id);
    await db.runAsync(
      'UPDATE routine_exercises SET deleted_at = ?, updated_at = ? WHERE routine_id = ? AND deleted_at IS NULL',
      t, t, id,
    );
  });
}

export function listRoutineExercises(db: SQLiteDatabase, routineId: string): Promise<RoutineExercise[]> {
  return db.getAllAsync<RoutineExercise>(
    `SELECT re.id, re.exercise_id, e.name, ${MUSCLE_GROUPS_LABEL} AS muscle_groups, e.load_type, re.position
     FROM routine_exercises re
     JOIN exercises e ON e.id = re.exercise_id
     WHERE re.routine_id = ? AND re.deleted_at IS NULL
     ORDER BY re.position`,
    routineId,
  );
}

/** Names of the routines that include this exercise, in routine order. */
export async function listRoutineNamesForExercise(db: SQLiteDatabase, exerciseId: string): Promise<string[]> {
  const rows = await db.getAllAsync<{ name: string }>(
    `SELECT DISTINCT r.name, r.position
     FROM routine_exercises re
     JOIN routines r ON r.id = re.routine_id AND r.deleted_at IS NULL
     WHERE re.exercise_id = ? AND re.deleted_at IS NULL
     ORDER BY r.position, r.name COLLATE NOCASE`,
    exerciseId,
  );
  return rows.map((r) => r.name);
}

export async function addExerciseToRoutine(
  db: SQLiteDatabase,
  routineId: string,
  exerciseId: string,
): Promise<void> {
  const row = await db.getFirstAsync<{ p: number | null }>(
    'SELECT MAX(position) AS p FROM routine_exercises WHERE routine_id = ? AND deleted_at IS NULL',
    routineId,
  );
  const t = now();
  await db.runAsync(
    `INSERT INTO routine_exercises (id, routine_id, exercise_id, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    newId(), routineId, exerciseId, (row?.p ?? -1) + 1, t, t,
  );
  await db.runAsync('UPDATE routines SET updated_at = ? WHERE id = ?', t, routineId);
}

export async function removeRoutineExercise(db: SQLiteDatabase, routineExerciseId: string): Promise<void> {
  const t = now();
  await db.runAsync(
    'UPDATE routine_exercises SET deleted_at = ?, updated_at = ? WHERE id = ?',
    t, t, routineExerciseId,
  );
}

/** Persist a new order: `orderedIds` are routine_exercises ids in display order. */
export async function reorderRoutineExercises(db: SQLiteDatabase, orderedIds: string[]): Promise<void> {
  const t = now();
  await db.withTransactionAsync(async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.runAsync(
        'UPDATE routine_exercises SET position = ?, updated_at = ? WHERE id = ? AND position <> ?',
        i, t, orderedIds[i], i,
      );
    }
  });
}

// ───────────────────────── Workouts ─────────────────────────

/**
 * Marks an exercise finished in a workout ("Finish exercise") and moves it to the end, so the
 * Finished part of the overview lists exercises in the order they were finished. No-op if it's
 * already finished.
 */
export async function finishWorkoutExercise(db: SQLiteDatabase, workoutId: string, exerciseId: string): Promise<void> {
  const t = now();
  await db.runAsync(
    `UPDATE workout_exercises
        SET finished_at = ?, updated_at = ?,
            position = (SELECT COALESCE(MAX(position), -1) + 1 FROM workout_exercises WHERE workout_id = ? AND deleted_at IS NULL)
      WHERE workout_id = ? AND exercise_id = ? AND deleted_at IS NULL AND finished_at IS NULL`,
    t, t, workoutId, workoutId, exerciseId,
  );
}

/**
 * Saves the overview after a drag: `orderedIds` (workout_exercises ids) top to bottom, and which of
 * them are in the Finished part. Exercises dragged into Finished get finished_at now; ones dragged
 * out lose it.
 *
 * Only this workout changes: the routine it came from keeps its order (the user decided reorders
 * here must never leak into the routine; change a routine's order in the routine editor).
 */
export async function arrangeWorkoutExercises(
  db: SQLiteDatabase,
  workoutId: string,
  orderedIds: string[],
  finishedIds: string[],
): Promise<void> {
  const t = now();
  const finished = new Set(finishedIds);
  await db.withTransactionAsync(async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.runAsync(
        'UPDATE workout_exercises SET position = ?, updated_at = ? WHERE id = ? AND workout_id = ? AND position <> ?',
        i, t, orderedIds[i], workoutId, i,
      );
      if (finished.has(orderedIds[i])) {
        await db.runAsync(
          'UPDATE workout_exercises SET finished_at = ?, updated_at = ? WHERE id = ? AND finished_at IS NULL',
          t, t, orderedIds[i],
        );
      } else {
        await db.runAsync(
          'UPDATE workout_exercises SET finished_at = NULL, updated_at = ? WHERE id = ? AND finished_at IS NOT NULL',
          t, orderedIds[i],
        );
      }
    }
  });
}

export function getActiveWorkout(db: SQLiteDatabase): Promise<Workout | null> {
  return db.getFirstAsync<Workout>(
    `SELECT id, routine_id, routine_name, started_at, ended_at, notes FROM workouts
     WHERE ended_at IS NULL AND deleted_at IS NULL
     ORDER BY started_at DESC LIMIT 1`,
  );
}

export function getWorkout(db: SQLiteDatabase, id: string): Promise<Workout | null> {
  return db.getFirstAsync<Workout>(
    'SELECT id, routine_id, routine_name, started_at, ended_at, notes FROM workouts WHERE id = ?',
    id,
  );
}

/**
 * Starts a workout, copying the routine's exercises into the workout.
 * Pass `past` to log a workout that already happened: it is created finished, with those times,
 * so it never counts as the workout in progress.
 */
export async function startWorkout(
  db: SQLiteDatabase,
  routineId: string | null,
  past?: { startedAt: number; endedAt: number },
): Promise<string> {
  const id = newId();
  const t = now();
  await db.withTransactionAsync(async () => {
    let routineName: string | null = null;
    if (routineId) {
      const r = await getRoutine(db, routineId);
      routineName = r?.name ?? null;
    }
    await db.runAsync(
      `INSERT INTO workouts (id, routine_id, routine_name, started_at, ended_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, routineId, routineName, past?.startedAt ?? t, past?.endedAt ?? null, t, t,
    );
    if (routineId) {
      const exercises = await listRoutineExercises(db, routineId);
      for (let i = 0; i < exercises.length; i++) {
        await db.runAsync(
          `INSERT INTO workout_exercises (id, workout_id, exercise_id, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          newId(), id, exercises[i].exercise_id, i, t, t,
        );
      }
    }
  });
  return id;
}

export async function finishWorkout(db: SQLiteDatabase, id: string): Promise<void> {
  const t = now();
  await db.runAsync('UPDATE workouts SET ended_at = ?, updated_at = ? WHERE id = ?', t, t, id);
}

/** Saves a workout's free-text note; blank (or only whitespace) clears it. */
export async function setWorkoutNotes(db: SQLiteDatabase, id: string, notes: string): Promise<void> {
  const value = notes.trim() === '' ? null : notes.trim();
  await db.runAsync(
    'UPDATE workouts SET notes = ?, updated_at = ? WHERE id = ? AND notes IS NOT ?',
    value, now(), id, value,
  );
}

export async function deleteWorkout(db: SQLiteDatabase, id: string): Promise<void> {
  const t = now();
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE workouts SET deleted_at = ?, updated_at = ? WHERE id = ?', t, t, id);
    await db.runAsync(
      'UPDATE workout_sets SET deleted_at = ?, updated_at = ? WHERE workout_id = ? AND deleted_at IS NULL',
      t, t, id,
    );
    await db.runAsync(
      'UPDATE workout_exercises SET deleted_at = ?, updated_at = ? WHERE workout_id = ? AND deleted_at IS NULL',
      t, t, id,
    );
  });
}

/**
 * A set's total load per rep, as SQL over `s` (workout_sets). MIRRORS setLoad in lib/load.ts:
 * barbell = bar + 2 × plates per side, a pair of dumbbells = 2 × one (1 × one side at a time),
 * everything else, levels and bodyweight as typed.
 */
const SET_LOAD = `(CASE WHEN s.load_type <> 'weight' THEN s.weight
                        WHEN s.equipment = 'barbell' THEN COALESCE(s.bar_weight, 0) + 2 * s.weight
                        WHEN s.equipment = 'dumbbells' AND s.per_side = 0 THEN 2 * s.weight
                        ELSE s.weight END)`;

/** Reps over both sides: a one-side-at-a-time set's reps are per side (lib/load.ts totalReps). */
const SET_REPS = `(s.reps * CASE WHEN s.per_side = 1 THEN 2 ELSE 1 END)`;

/**
 * kg volume of a set, as SQL over `s` (workout_sets): total load × reps (both sides) for kg sets,
 * and (bodyweight + added) × reps for bodyweight sets when the user's bodyweight is known (the
 * bodyweight is bound twice; 0 = unknown, so bodyweight sets count 0). Added weight is negative
 * for machine assistance, and the load never goes below 0. Level sets never count.
 */
const SET_VOLUME = `CASE WHEN s.load_type = 'weight' THEN ${SET_LOAD} * ${SET_REPS}
                        WHEN s.load_type = 'bodyweight' THEN (CASE WHEN ? > 0 THEN MAX(? + s.weight, 0) ELSE 0 END) * ${SET_REPS}
                        ELSE 0 END`;

/** Finished workouts, newest first. Omit `limit` for all of them. `bodyweight` (kg, 0 = unknown) feeds volume. */
export function listWorkoutHistory(db: SQLiteDatabase, limit?: number, bodyweight = 0): Promise<WorkoutSummary[]> {
  return db.getAllAsync<WorkoutSummary>(
    `SELECT w.id, w.routine_id, w.routine_name, w.started_at, w.ended_at, w.notes,
            COUNT(s.id)                      AS set_count,
            COUNT(DISTINCT s.exercise_id)    AS exercise_count,
            COALESCE(SUM(${SET_VOLUME}), 0) AS volume
     FROM workouts w
     LEFT JOIN workout_sets s ON s.workout_id = w.id AND s.deleted_at IS NULL
     WHERE w.deleted_at IS NULL AND w.ended_at IS NOT NULL
     GROUP BY w.id
     ORDER BY w.started_at DESC
     LIMIT ?`,
    bodyweight, bodyweight,
    limit ?? -1, // SQLite: a negative LIMIT means no limit
  );
}

export async function countWorkoutHistory(db: SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM workouts WHERE deleted_at IS NULL AND ended_at IS NOT NULL',
  );
  return row?.n ?? 0;
}

export function listWorkoutExercises(db: SQLiteDatabase, workoutId: string): Promise<WorkoutExercise[]> {
  return db.getAllAsync<WorkoutExercise>(
    `SELECT we.id, we.exercise_id, e.name, e.load_type, ${EX_SETUP}, we.position, we.finished_at,
            (SELECT COUNT(*) FROM workout_sets s
             WHERE s.workout_id = we.workout_id AND s.exercise_id = we.exercise_id
               AND s.deleted_at IS NULL) AS set_count
     FROM workout_exercises we
     JOIN exercises e ON e.id = we.exercise_id
     WHERE we.workout_id = ? AND we.deleted_at IS NULL
     ORDER BY we.position`,
    workoutId,
  );
}

export async function addExerciseToWorkout(
  db: SQLiteDatabase,
  workoutId: string,
  exerciseId: string,
): Promise<void> {
  const existing = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM workout_exercises WHERE workout_id = ? AND exercise_id = ? AND deleted_at IS NULL',
    workoutId, exerciseId,
  );
  if (existing) return;
  const row = await db.getFirstAsync<{ p: number | null }>(
    'SELECT MAX(position) AS p FROM workout_exercises WHERE workout_id = ? AND deleted_at IS NULL',
    workoutId,
  );
  const t = now();
  await db.runAsync(
    `INSERT INTO workout_exercises (id, workout_id, exercise_id, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    newId(), workoutId, exerciseId, (row?.p ?? -1) + 1, t, t,
  );
}

// ───────────────────────── Sets ─────────────────────────

export function listSets(db: SQLiteDatabase, workoutId: string, exerciseId: string): Promise<WorkoutSet[]> {
  return db.getAllAsync<WorkoutSet>(
    `SELECT id, workout_id, exercise_id, set_index, weight, reps, load_type, created_at, ${SET_SETUP} FROM workout_sets
     WHERE workout_id = ? AND exercise_id = ? AND deleted_at IS NULL
     ORDER BY set_index`,
    workoutId, exerciseId,
  );
}

export function listAllSetsForWorkout(db: SQLiteDatabase, workoutId: string): Promise<(WorkoutSet & { name: string })[]> {
  return db.getAllAsync(
    `SELECT s.id, s.workout_id, s.exercise_id, s.set_index, s.weight, s.reps, s.load_type, s.created_at,
            s.equipment, s.bar_weight, s.per_side, e.name
     FROM workout_sets s JOIN exercises e ON e.id = s.exercise_id
     WHERE s.workout_id = ? AND s.deleted_at IS NULL
     ORDER BY s.created_at`,
    workoutId,
  );
}

export async function addSet(
  db: SQLiteDatabase,
  workoutId: string,
  exerciseId: string,
  weight: number,
  reps: number,
): Promise<string> {
  const row = await db.getFirstAsync<{ i: number | null }>(
    'SELECT MAX(set_index) AS i FROM workout_sets WHERE workout_id = ? AND exercise_id = ? AND deleted_at IS NULL',
    workoutId, exerciseId,
  );
  const t = now();
  const id = newId();
  await db.runAsync(
    // The set copies the exercise's unit and setup as they are now (lib/load.ts setupForSet)
    `INSERT INTO workout_sets (id, workout_id, exercise_id, set_index, weight, reps, load_type,
                               equipment, bar_weight, per_side, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, COALESCE(e.load_type, 'weight'),
            e.equipment, CASE WHEN e.equipment = 'barbell' THEN e.bar_weight END, COALESCE(e.unilateral, 0), ?, ?
     FROM (SELECT 1) LEFT JOIN exercises e ON e.id = ?`,
    id, workoutId, exerciseId, (row?.i ?? 0) + 1, weight, reps, t, t, exerciseId,
  );
  return id;
}

export async function updateSet(db: SQLiteDatabase, setId: string, weight: number, reps: number): Promise<void> {
  await db.runAsync(
    'UPDATE workout_sets SET weight = ?, reps = ?, updated_at = ? WHERE id = ?',
    weight, reps, now(), setId,
  );
}

/** Soft-deletes a set and closes the gap: later sets of that exercise in that workout move up one. */
export async function deleteSet(db: SQLiteDatabase, setId: string): Promise<void> {
  const t = now();
  await db.withTransactionAsync(async () => {
    const set = await db.getFirstAsync<{ workout_id: string; exercise_id: string; set_index: number }>(
      'SELECT workout_id, exercise_id, set_index FROM workout_sets WHERE id = ? AND deleted_at IS NULL',
      setId,
    );
    if (!set) return;
    await db.runAsync('UPDATE workout_sets SET deleted_at = ?, updated_at = ? WHERE id = ?', t, t, setId);
    await db.runAsync(
      `UPDATE workout_sets SET set_index = set_index - 1, updated_at = ?
       WHERE workout_id = ? AND exercise_id = ? AND deleted_at IS NULL AND set_index > ?`,
      t, set.workout_id, set.exercise_id, set.set_index,
    );
  });
}

/**
 * Sets from the most recent workout before `before` (a workout's started_at) that included this
 * exercise. The cut-off matters when logging or editing a past workout: it compares against what
 * came before it, not against newer workouts.
 */
export async function previousSets(
  db: SQLiteDatabase,
  exerciseId: string,
  excludeWorkoutId: string,
  before: number,
): Promise<{ started_at: number; sets: WorkoutSet[] } | null> {
  const last = await db.getFirstAsync<{ id: string; started_at: number }>(
    `SELECT w.id, w.started_at FROM workouts w
     WHERE w.deleted_at IS NULL AND w.id <> ? AND w.started_at < ?
       AND EXISTS (SELECT 1 FROM workout_sets s
                   WHERE s.workout_id = w.id AND s.exercise_id = ? AND s.deleted_at IS NULL)
     ORDER BY w.started_at DESC LIMIT 1`,
    excludeWorkoutId, before, exerciseId,
  );
  if (!last) return null;
  return { started_at: last.started_at, sets: await listSets(db, last.id, exerciseId) };
}

// ───────────────────────── Progress ─────────────────────────

/** Exercises that have at least one logged set, most recently done first, then most-trained. */
export function listTrainedExercises(db: SQLiteDatabase): Promise<TrainedExercise[]> {
  return db.getAllAsync(
    `SELECT e.id, e.name, ${MUSCLE_GROUPS_LABEL} AS muscle_groups, e.load_type,
            COUNT(DISTINCT s.workout_id) AS session_count, MAX(w.started_at) AS last_at
     FROM exercises e
     JOIN workout_sets s ON s.exercise_id = e.id AND s.deleted_at IS NULL
     JOIN workouts w ON w.id = s.workout_id AND w.deleted_at IS NULL
     GROUP BY e.id
     ORDER BY last_at DESC, session_count DESC, e.name COLLATE NOCASE`,
  );
}

/**
 * Per-workout aggregates for one exercise, oldest first.
 * Weights are totals (SET_LOAD: bar + both sides, both dumbbells), reps count both sides of a
 * one-side-at-a-time set except max_reps. best_e1rm uses the Epley formula: load × (1 + reps / 30).
 */
export function exerciseStats(
  db: SQLiteDatabase,
  exerciseId: string,
  loadType: LoadType,
): Promise<ExerciseSessionStats[]> {
  return db.getAllAsync<ExerciseSessionStats>(
    `SELECT w.id AS workout_id, w.started_at,
            MAX(${SET_LOAD})                                       AS top_weight,
            MAX(CASE WHEN s.reps = 1 THEN ${SET_LOAD}
                     ELSE ${SET_LOAD} * (1.0 + s.reps / 30.0) END) AS best_e1rm,
            SUM(${SET_LOAD} * ${SET_REPS})                         AS volume,
            SUM(${SET_REPS})                                       AS total_reps,
            MAX(s.reps)                                           AS max_reps,
            COUNT(*)                                              AS set_count
     FROM workout_sets s
     JOIN workouts w ON w.id = s.workout_id
     WHERE s.exercise_id = ? AND s.load_type = ? AND s.deleted_at IS NULL AND w.deleted_at IS NULL
     GROUP BY w.id
     ORDER BY w.started_at`,
    exerciseId, loadType,
  );
}

/** The units this exercise has sets logged in (e.g. both, after switching gyms). */
export async function listLoggedUnits(db: SQLiteDatabase, exerciseId: string): Promise<LoadType[]> {
  const rows = await db.getAllAsync<{ load_type: LoadType }>(
    `SELECT DISTINCT s.load_type
     FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
     WHERE s.exercise_id = ? AND s.deleted_at IS NULL AND w.deleted_at IS NULL`,
    exerciseId,
  );
  return rows.map((r) => r.load_type);
}

// ───────────────────────── Backup (JSON export / import) ─────────────────────────

/**
 * Everything worth keeping, as a BackupFile: exercises (plus deleted ones that history still
 * uses), routines, and finished workouts with their sets. A workout in progress is left out.
 */
export async function exportBackup(db: SQLiteDatabase): Promise<BackupFile> {
  const exRows = await db.getAllAsync<{ id: string; name: string; load_type: LoadType; deleted: number } & ExerciseSetup>(
    `SELECT e.id, e.name, e.load_type, ${EX_SETUP}, e.deleted_at IS NOT NULL AS deleted
     FROM exercises e
     WHERE e.deleted_at IS NULL
        OR EXISTS (SELECT 1 FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
                   WHERE s.exercise_id = e.id AND s.deleted_at IS NULL AND w.deleted_at IS NULL)
     ORDER BY e.deleted_at IS NOT NULL, e.name COLLATE NOCASE`,
  );
  const links = await listExerciseMuscleGroupLinks(db);

  // The file references exercises by name, so names must be unique within it
  const fileName = new Map<string, string>();
  const used = new Set<string>();
  const exercises: BackupExercise[] = exRows.map((e) => {
    let name = e.name;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${e.name} (${n})`;
    used.add(name.toLowerCase());
    fileName.set(e.id, name);
    return {
      id: e.id,
      name,
      loadType: e.load_type,
      ...(e.equipment ? { equipment: e.equipment } : {}),
      ...(e.unilateral ? { unilateral: true } : {}),
      ...(e.bar_weight != null ? { barWeight: e.bar_weight } : {}),
      muscleGroups: links.filter((l) => l.exercise_id === e.id).map((l) => l.name).sort(),
      ...(e.deleted ? { deleted: true } : {}),
    };
  });

  const routineRows = await db.getAllAsync<{ id: string; name: string }>(
    'SELECT id, name FROM routines WHERE deleted_at IS NULL ORDER BY position, name COLLATE NOCASE',
  );
  const routines = [];
  for (const r of routineRows) {
    const items = await listRoutineExercises(db, r.id);
    routines.push({ id: r.id, name: r.name, exercises: items.map((x) => fileName.get(x.exercise_id) ?? x.name) });
  }

  const workoutRows = await db.getAllAsync<Workout>(
    `SELECT id, routine_id, routine_name, started_at, ended_at, notes FROM workouts
     WHERE deleted_at IS NULL AND ended_at IS NOT NULL ORDER BY started_at`,
  );
  const workouts: BackupWorkout[] = [];
  for (const w of workoutRows) {
    const order = await db.getAllAsync<{ exercise_id: string }>(
      'SELECT exercise_id FROM workout_exercises WHERE workout_id = ? AND deleted_at IS NULL ORDER BY position',
      w.id,
    );
    const sets = await db.getAllAsync<WorkoutSet>(
      `SELECT id, workout_id, exercise_id, set_index, weight, reps, load_type, created_at, ${SET_SETUP} FROM workout_sets
       WHERE workout_id = ? AND deleted_at IS NULL ORDER BY set_index`,
      w.id,
    );
    // Listed exercises first (even with no sets), then any that only have sets
    const ids = [...new Set([...order.map((o) => o.exercise_id), ...sets.map((s) => s.exercise_id)])];
    workouts.push({
      id: w.id,
      routine: w.routine_name,
      startedAt: toLocalIso(w.started_at),
      endedAt: toLocalIso(w.ended_at ?? w.started_at),
      notes: w.notes,
      exercises: ids
        .filter((id) => fileName.has(id))
        .map((id) => ({
          exercise: fileName.get(id)!,
          sets: sets
            .filter((s) => s.exercise_id === id)
            // The set's own setup is written out explicitly (even when empty), so importing never
            // fills it in from the exercise's current setup
            .map((s) => ({
              id: s.id,
              weight: s.weight,
              reps: s.reps,
              loadType: s.load_type,
              equipment: s.equipment,
              barWeight: s.bar_weight,
              perSide: !!s.per_side,
            })),
        })),
    });
  }

  return { format: 'workout-manager', version: 1, exportedAt: toLocalIso(now()), exercises, routines, workouts };
}

/**
 * Adds a BackupFile's contents to the database, in one transaction. Additive only: nothing on
 * the phone is changed or deleted.
 *  - Exercises match by id, then by name (case-insensitive); unmatched ones are created.
 *  - Routines are skipped if their id or name already exists.
 *  - Workouts are skipped if their id already exists, so importing the same file twice is harmless.
 */
export async function importBackup(db: SQLiteDatabase, file: BackupFile): Promise<ImportResult> {
  const result: ImportResult = {
    exercisesAdded: 0,
    exercisesMatched: 0,
    routinesAdded: 0,
    workoutsAdded: 0,
    workoutsSkipped: 0,
    setsAdded: 0,
  };
  const t = now();

  await db.withTransactionAsync(async () => {
    // Exercises: file name (lower case) -> database id, and database id -> current unit
    const exId = new Map<string, string>();
    const exLoad = new Map<string, LoadType>();
    // Database id -> the file exercise's setup: the default for its sets that don't carry their own
    const fileSetup = new Map<string, ExerciseSetup>();
    for (const e of file.exercises) {
      const setup: ExerciseSetup = {
        equipment: e.equipment ?? null,
        unilateral: e.unilateral ? 1 : 0,
        bar_weight: e.equipment === 'barbell' ? e.barWeight ?? null : null,
      };
      let row = e.id
        ? await db.getFirstAsync<{ id: string; load_type: LoadType }>('SELECT id, load_type FROM exercises WHERE id = ?', e.id)
        : null;
      if (!row && !e.deleted) {
        row = await db.getFirstAsync<{ id: string; load_type: LoadType }>(
          `SELECT id, load_type FROM exercises WHERE lower(name) = lower(?) AND deleted_at IS NULL
           ORDER BY created_at LIMIT 1`,
          e.name,
        );
      }
      if (row) {
        result.exercisesMatched++;
        // A matched exercise with nothing logged yet (e.g. a default seeded on a fresh install) takes
        // the file's unit, so importing history done in levels doesn't leave it on kg
        if (e.loadType && e.loadType !== row.load_type) {
          const used = await db.getFirstAsync('SELECT 1 FROM workout_sets WHERE exercise_id = ? AND deleted_at IS NULL LIMIT 1', row.id);
          if (!used) {
            await db.runAsync('UPDATE exercises SET load_type = ?, updated_at = ? WHERE id = ?', e.loadType, t, row.id);
            row = { ...row, load_type: e.loadType };
          }
        }
        // Likewise its setup (equipment, per side, bar weight), when the file has one
        if (e.equipment) {
          const used = await db.getFirstAsync('SELECT 1 FROM workout_sets WHERE exercise_id = ? AND deleted_at IS NULL LIMIT 1', row.id);
          if (!used) {
            await db.runAsync(
              'UPDATE exercises SET equipment = ?, unilateral = ?, bar_weight = ?, updated_at = ? WHERE id = ?',
              setup.equipment, setup.unilateral, setup.bar_weight, t, row.id,
            );
          }
        }
      } else {
        const id = e.id ?? newId();
        const loadType = e.loadType ?? 'weight';
        await db.runAsync(
          `INSERT INTO exercises (id, name, load_type, equipment, unilateral, bar_weight, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id, e.name, loadType, setup.equipment, setup.unilateral, setup.bar_weight, t, t, e.deleted ? t : null,
        );
        for (const g of new Set(e.muscleGroups ?? [])) {
          const groupId = await findOrInsertMuscleGroup(db, g, t);
          await db.runAsync(
            'INSERT INTO exercise_muscle_groups (id, exercise_id, muscle_group_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
            newId(), id, groupId, t, t,
          );
        }
        row = { id, load_type: loadType };
        result.exercisesAdded++;
      }
      exId.set(e.name.toLowerCase(), row.id);
      exLoad.set(row.id, row.load_type);
      fileSetup.set(row.id, setup);
    }

    for (const r of file.routines ?? []) {
      const exists = await db.getFirstAsync(
        'SELECT 1 FROM routines WHERE id = ? OR (lower(name) = lower(?) AND deleted_at IS NULL)',
        r.id ?? '', r.name,
      );
      if (exists) continue;
      const id = r.id ?? newId();
      await db.runAsync(
        'INSERT INTO routines (id, name, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        id, r.name, await nextRoutinePosition(db), t, t,
      );
      const ids = [...new Set(r.exercises.map((n) => exId.get(n.toLowerCase())!))];
      for (let i = 0; i < ids.length; i++) {
        await db.runAsync(
          `INSERT INTO routine_exercises (id, routine_id, exercise_id, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          newId(), id, ids[i], i, t, t,
        );
      }
      result.routinesAdded++;
    }

    for (const w of file.workouts) {
      if (w.id && (await db.getFirstAsync('SELECT 1 FROM workouts WHERE id = ?', w.id))) {
        result.workoutsSkipped++;
        continue;
      }
      const id = w.id ?? newId();
      const startedAt = fromLocalIso(w.startedAt)!;
      const endedAt = w.endedAt ? fromLocalIso(w.endedAt)! : startedAt; // imports are always finished
      const routine = w.routine
        ? await db.getFirstAsync<{ id: string }>(
            'SELECT id FROM routines WHERE lower(name) = lower(?) AND deleted_at IS NULL',
            w.routine,
          )
        : null;
      await db.runAsync(
        `INSERT INTO workouts (id, routine_id, routine_name, started_at, ended_at, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id, routine?.id ?? null, w.routine ?? null, startedAt, endedAt, w.notes ?? null, t, t,
      );

      // Merge repeated entries for the same exercise, keeping first-seen order
      const byExercise = new Map<string, BackupWorkout['exercises'][number]['sets']>();
      for (const we of w.exercises) {
        const eid = exId.get(we.exercise.toLowerCase())!;
        byExercise.set(eid, [...(byExercise.get(eid) ?? []), ...we.sets]);
      }
      // Spread set timestamps across the workout so ordering by created_at matches the file
      const total = [...byExercise.values()].reduce((n, s) => n + s.length, 0);
      const step = (endedAt - startedAt) / (total + 1);
      let seq = 0;
      let position = 0;
      for (const [eid, sets] of byExercise) {
        await db.runAsync(
          `INSERT INTO workout_exercises (id, workout_id, exercise_id, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          newId(), id, eid, position++, t, t,
        );
        for (let i = 0; i < sets.length; i++) {
          const s = sets[i];
          const taken = s.id ? await db.getFirstAsync('SELECT 1 FROM workout_sets WHERE id = ?', s.id) : null;
          // The set's setup: its own if the file has it (exports always do), else its exercise's in the file
          const ex = fileSetup.get(eid) ?? NO_SETUP;
          const equipment = s.equipment !== undefined ? s.equipment : ex.equipment;
          const barWeight = equipment === 'barbell' ? (s.barWeight !== undefined ? s.barWeight : ex.bar_weight) : null;
          const perSide = s.perSide !== undefined ? s.perSide : !!ex.unilateral;
          await db.runAsync(
            `INSERT INTO workout_sets (id, workout_id, exercise_id, set_index, weight, reps, load_type,
                                       equipment, bar_weight, per_side, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            s.id && !taken ? s.id : newId(), id, eid, i + 1, s.weight, s.reps,
            s.loadType ?? exLoad.get(eid) ?? 'weight', equipment, barWeight, perSide ? 1 : 0,
            Math.round(startedAt + step * ++seq), t,
          );
          result.setsAdded++;
        }
      }
      result.workoutsAdded++;
    }
  });

  return result;
}

// ───────────────────────── Personal records ─────────────────────────

/**
 * Every live set of one exercise, oldest first (by workout start, then set order). The input for
 * personal-record detection in lib/records.ts, which works out what was a record at the time.
 */
export function listExerciseSetHistory(db: SQLiteDatabase, exerciseId: string): Promise<SetHistoryRow[]> {
  return db.getAllAsync<SetHistoryRow>(
    `SELECT s.id, s.workout_id, w.started_at, s.set_index, s.weight, s.reps, s.load_type, s.equipment, s.bar_weight, s.per_side
     FROM workout_sets s
     JOIN workouts w ON w.id = s.workout_id AND w.deleted_at IS NULL
     WHERE s.exercise_id = ? AND s.deleted_at IS NULL
     ORDER BY w.started_at, s.set_index, s.id`,
    exerciseId,
  );
}

/** Distinct exercises that have sets in any of these workouts. */
export async function listExercisesInWorkouts(db: SQLiteDatabase, workoutIds: string[]): Promise<string[]> {
  if (workoutIds.length === 0) return [];
  const rows = await db.getAllAsync<{ exercise_id: string }>(
    `SELECT DISTINCT exercise_id FROM workout_sets
     WHERE deleted_at IS NULL AND workout_id IN (${workoutIds.map(() => '?').join(', ')})`,
    ...workoutIds,
  );
  return rows.map((r) => r.exercise_id);
}

// ───────────────────────── Consistency ─────────────────────────

/** Every finished workout with its start time and set count, oldest first (for the training calendar). */
export function listTrainingLog(db: SQLiteDatabase): Promise<{ id: string; started_at: number; set_count: number }[]> {
  return db.getAllAsync(
    `SELECT w.id, w.started_at,
            (SELECT COUNT(*) FROM workout_sets s WHERE s.workout_id = w.id AND s.deleted_at IS NULL) AS set_count
     FROM workouts w
     WHERE w.deleted_at IS NULL AND w.ended_at IS NOT NULL
     ORDER BY w.started_at`,
  );
}

// ───────────────────────── Muscle-group balance ─────────────────────────

/**
 * Sets per (muscle group, workout), counting each set fully for every group its exercise belongs
 * to (the exercise's current groups). Includes a workout in progress, so today counts.
 */
export function listMuscleGroupSetLog(
  db: SQLiteDatabase,
): Promise<{ group_id: string; name: string; started_at: number; sets: number }[]> {
  return db.getAllAsync(
    `SELECT mg.id AS group_id, mg.name, w.started_at, COUNT(s.id) AS sets
     FROM workout_sets s
     JOIN workouts w ON w.id = s.workout_id AND w.deleted_at IS NULL
     JOIN exercise_muscle_groups emg ON emg.exercise_id = s.exercise_id AND emg.deleted_at IS NULL
     JOIN muscle_groups mg ON mg.id = emg.muscle_group_id AND mg.deleted_at IS NULL
     WHERE s.deleted_at IS NULL
     GROUP BY mg.id, w.id`,
  );
}

/** Muscle groups used by at least one current (not deleted) exercise. */
export function listUsedMuscleGroups(db: SQLiteDatabase): Promise<MuscleGroup[]> {
  return db.getAllAsync<MuscleGroup>(
    `SELECT DISTINCT mg.id, mg.name
     FROM muscle_groups mg
     JOIN exercise_muscle_groups emg ON emg.muscle_group_id = mg.id AND emg.deleted_at IS NULL
     JOIN exercises e ON e.id = emg.exercise_id AND e.deleted_at IS NULL
     WHERE mg.deleted_at IS NULL
     ORDER BY mg.name COLLATE NOCASE`,
  );
}

// ───────────────────────── Workout trends ─────────────────────────

/**
 * Every finished workout with its totals, oldest first: set count, kg volume (see SET_VOLUME;
 * `bodyweight` in kg, 0 = unknown), and created_at, which tells live-tracked workouts (created when started) apart from
 * imported or back-filled ones (created later, with made-up times).
 */
export function listWorkoutTrendLog(db: SQLiteDatabase, bodyweight = 0): Promise<
  { id: string; started_at: number; ended_at: number; created_at: number; set_count: number; volume: number }[]
> {
  return db.getAllAsync(
    `SELECT w.id, w.started_at, w.ended_at, w.created_at,
            COUNT(s.id) AS set_count,
            COALESCE(SUM(${SET_VOLUME}), 0) AS volume
     FROM workouts w
     LEFT JOIN workout_sets s ON s.workout_id = w.id AND s.deleted_at IS NULL
     WHERE w.deleted_at IS NULL AND w.ended_at IS NOT NULL
     GROUP BY w.id
     ORDER BY w.started_at`,
    bodyweight, bodyweight,
  );
}
