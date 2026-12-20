/**
 * How an exercise's load is measured: kilograms, a machine's level number, or bodyweight. For
 * bodyweight sets `weight` is the added weight in kg (0 = bodyweight only, 10 = belt with 10 kg).
 */
export type LoadType = 'weight' | 'level' | 'bodyweight';

/**
 * What an exercise is done with, which says what the typed weight means (see lib/load.ts):
 *  - barbell:       plates on ONE side; total = bar_weight + 2 × weight
 *  - fixed_barbell: EZ / fixed bars, the total as typed (bar included)
 *  - dumbbells:     one dumbbell of a pair; total = 2 × weight (1 × when one side at a time)
 *  - dumbbell:      a single dumbbell held in both hands; total = weight
 *  - machine:       the stack total (or a level), as typed
 *  - bodyweight:    added kg, as for the 'bodyweight' unit
 * null = not set yet (exercises from before v10): the weight is taken as typed.
 */
export type Equipment = 'barbell' | 'fixed_barbell' | 'dumbbells' | 'dumbbell' | 'machine' | 'bodyweight';

/** How an exercise is done; sets copy it when logged, so changing it later doesn't rewrite history. */
export interface ExerciseSetup {
  equipment: Equipment | null;
  /** 1 = one side at a time (reps are per side), 0 = both together. */
  unilateral: number;
  /** Empty bar weight in kg (barbell only); null = not set, the total is the plates only. */
  bar_weight: number | null;
}

export interface Exercise extends ExerciseSetup {
  id: string;
  name: string;
  /** Display label of the exercise's muscle groups, e.g. "Chest, Shoulders"; null if none. */
  muscle_groups: string | null;
  load_type: LoadType;
}

/** Any exercise with how often it's been done (0 / null when never), as listed in the exercise picker. */
export interface ExerciseUsage extends Exercise {
  session_count: number;
  last_at: number | null;
}

/** An exercise with logged sets, as listed on the Progress tab. */
export interface TrainedExercise extends Exercise {
  session_count: number;
  /** started_at of the most recent workout with this exercise. */
  last_at: number;
}

export interface MuscleGroup {
  id: string;
  name: string;
}

export interface Routine {
  id: string;
  name: string;
  exercise_count: number;
}

export interface RoutineExercise {
  id: string; // routine_exercises.id
  exercise_id: string;
  name: string;
  /** Display label of the exercise's muscle groups, e.g. "Chest, Shoulders"; null if none. */
  muscle_groups: string | null;
  load_type: LoadType;
  position: number;
}

export interface Workout {
  id: string;
  routine_id: string | null;
  routine_name: string | null;
  started_at: number;
  ended_at: number | null;
  notes: string | null;
}

export interface WorkoutSummary extends Workout {
  set_count: number;
  exercise_count: number;
  volume: number;
}

/** An exercise in a workout, with its setup (decides the unit switch and what to type). */
export interface WorkoutExercise extends ExerciseSetup {
  id: string; // workout_exercises.id
  exercise_id: string;
  name: string;
  load_type: LoadType;
  position: number;
  set_count: number;
  /** When "Finish exercise" was used (or the card was dragged into Finished); null = active. */
  finished_at: number | null;
}

export interface WorkoutSet {
  id: string;
  workout_id: string;
  exercise_id: string;
  set_index: number;
  weight: number;
  reps: number;
  /** Unit this set was logged in (copied from the exercise at logging time). */
  load_type: LoadType;
  created_at: number;
  /** The exercise's setup when this set was logged (v10); see SetSetup. */
  equipment: Equipment | null;
  bar_weight: number | null;
  /** 1 = reps are per side (one side at a time). */
  per_side: number;
}

/** The fields of a set that decide its total load and volume (lib/load.ts). */
export type SetSetup = Pick<WorkoutSet, 'weight' | 'reps' | 'load_type' | 'equipment' | 'bar_weight' | 'per_side'>;

/** One set in an exercise's history, with its workout's start time (for personal records). */
export interface SetHistoryRow {
  id: string;
  workout_id: string;
  started_at: number;
  set_index: number;
  weight: number;
  reps: number;
  load_type: LoadType;
  equipment: Equipment | null;
  bar_weight: number | null;
  per_side: number;
}

/** One point per workout for a given exercise — feeds the progress charts. */
export interface ExerciseSessionStats {
  workout_id: string;
  started_at: number;
  top_weight: number;
  best_e1rm: number;
  volume: number;
  total_reps: number;
  /** Most reps in a single set (charted for bodyweight exercises). */
  max_reps: number;
  set_count: number;
}

// ───────────────────────── Backup file (JSON export / import) ─────────────────────────
// Human-readable and nested. Exercises and routines are referenced by name within the file.
// Ids are optional: when present, importing the same file twice adds nothing new.
// Times are local "YYYY-MM-DDTHH:mm" strings.

export interface BackupFile {
  format: 'workout-manager';
  version: 1;
  exportedAt?: string;
  exercises: BackupExercise[];
  routines?: BackupRoutine[];
  workouts: BackupWorkout[];
}

export interface BackupExercise {
  id?: string;
  name: string;
  loadType?: LoadType;
  muscleGroups?: string[];
  /** v10 setup; absent in older backups (= not set). */
  equipment?: Equipment;
  unilateral?: boolean;
  barWeight?: number;
  /** Deleted in the app but still referenced by logged sets. */
  deleted?: boolean;
}

export interface BackupRoutine {
  id?: string;
  name: string;
  /** Exercise names, in order. */
  exercises: string[];
}

export interface BackupWorkout {
  id?: string;
  /** Routine name (the snapshot shown in history); null for an empty workout. */
  routine?: string | null;
  startedAt: string;
  endedAt?: string | null;
  notes?: string | null;
  exercises: { exercise: string; sets: BackupSet[] }[];
}

export interface BackupSet {
  id?: string;
  weight: number;
  reps: number;
  /** Defaults to the exercise's unit. */
  loadType?: LoadType;
  /** The setup the set was logged with; each defaults to the file exercise's setup. */
  equipment?: Equipment | null;
  barWeight?: number | null;
  perSide?: boolean;
}

export interface ImportResult {
  exercisesAdded: number;
  exercisesMatched: number;
  routinesAdded: number;
  workoutsAdded: number;
  workoutsSkipped: number;
  setsAdded: number;
}
