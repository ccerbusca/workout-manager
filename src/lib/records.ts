import type { SQLiteDatabase } from 'expo-sqlite';
import { listExerciseSetHistory, listExercisesInWorkouts } from '../db/repo';
import type { LoadType, SetHistoryRow } from '../db/types';
import { formatLoad, formatWeight } from './format';
import { setLoad } from './load';

/*
 * Personal records, worked out from an exercise's set history (no stored state, so editing or
 * deleting sets, or back-filling past workouts, can never leave stale records).
 *
 * Loads are TOTALS (lib/load.ts setLoad: bar + both sides, both dumbbells), so records stay
 * comparable whatever was typed. Reps are per side for one-side-at-a-time sets.
 *
 * A set is a record when it beats every EARLIER set of the same exercise in the same unit
 * (kg, levels and bodyweight are never compared). "Earlier" = earlier workout, or earlier in the same workout.
 * Three kinds:
 *  - weight: heaviest weight (or highest level, or most added weight on a bodyweight exercise,
 *            where less assistance, i.e. a less negative number, also counts as heavier) ever
 *  - e1rm:   best estimated one-rep max (Epley), kg only
 *  - reps:   more reps than ever at this weight/level or heavier
 * To avoid noise, nothing counts as a record in the first workout an exercise was done in (per
 * unit), and a rep record needs an earlier set at that weight or heavier to compare against.
 */

export type PrKind = 'weight' | 'e1rm' | 'reps';

export interface PrHit {
  kind: PrKind;
  unit: LoadType;
  /** The new best (kg, level, est. 1RM kg, or reps). */
  value: number;
  /** The best it beat. */
  previous: number;
  /** For rep records: the weight/level the reps were done at. */
  at?: number;
}

/** Epley estimated one-rep max: weight × (1 + reps/30), or the weight itself for a single. */
export function e1rm(weight: number, reps: number): number {
  return reps === 1 ? weight : weight * (1 + reps / 30);
}

const EPS = 1e-9;

/** Record hits per set id, for every set in the history that was a record when it was done. */
export function findRecords(history: SetHistoryRow[]): Map<string, PrHit[]> {
  const out = new Map<string, PrHit[]>();
  const earlier: Record<LoadType, SetHistoryRow[]> = { weight: [], level: [], bodyweight: [] };
  const firstWorkout: Partial<Record<LoadType, string>> = {};

  for (const s of history) {
    const unit = s.load_type;
    const prior = earlier[unit];
    firstWorkout[unit] ??= s.workout_id;

    if (prior.length > 0 && s.workout_id !== firstWorkout[unit]) {
      const hits: PrHit[] = [];

      const load = setLoad(s);
      const maxWeight = Math.max(...prior.map(setLoad));
      if (load > maxWeight + EPS) hits.push({ kind: 'weight', unit, value: load, previous: maxWeight });

      if (unit === 'weight') {
        const maxE = Math.max(...prior.map((p) => e1rm(setLoad(p), p.reps)));
        const mine = e1rm(load, s.reps);
        if (mine > maxE + EPS) hits.push({ kind: 'e1rm', unit, value: mine, previous: maxE });
      }

      const heavierOrEqual = prior.filter((p) => setLoad(p) >= load - EPS);
      if (heavierOrEqual.length > 0) {
        const maxReps = Math.max(...heavierOrEqual.map((p) => p.reps));
        if (s.reps > maxReps) hits.push({ kind: 'reps', unit, value: s.reps, previous: maxReps, at: load });
      }

      if (hits.length) out.set(s.id, hits);
    }
    prior.push(s);
  }
  return out;
}

/** The most notable hit, for one-line messages: heaviest beats est. 1RM beats reps. */
export function mainHit(hits: PrHit[]): PrHit {
  const order: PrKind[] = ['weight', 'e1rm', 'reps'];
  return [...hits].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))[0];
}

const round1 = (n: number) => formatWeight(Math.round(n * 10) / 10);

/**
 * "Heaviest: 17.5 kg (was 16 kg)", "Best est. 1RM: 23.3 kg (was 21.9 kg)", "Most reps at 16 kg+: 9 (was 8)";
 * bodyweight: "Most added weight: BW +10 kg (was BW +5 kg)", "Least assistance: BW −20 kg (was BW −30 kg)",
 * "Most reps: 12 (was 10)", "Most reps at BW −20 kg or less assistance: 9 (was 8)".
 */
export function describeHit(h: PrHit): string {
  switch (h.kind) {
    case 'weight':
      if (h.unit === 'bodyweight') {
        const what = h.value > 0 ? 'Most added weight' : 'Least assistance';
        return `${what}: ${formatLoad(h.value, h.unit)} (was ${formatLoad(h.previous, h.unit)})`;
      }
      return h.unit === 'level'
        ? `Highest level: ${formatWeight(h.value)} (was ${formatWeight(h.previous)})`
        : `Heaviest: ${formatLoad(h.value, 'weight')} (was ${formatLoad(h.previous, 'weight')})`;
    case 'e1rm':
      return `Best est. 1RM: ${round1(h.value)} kg (was ${round1(h.previous)} kg)`;
    case 'reps':
      if (h.unit === 'bodyweight' && !h.at) return `Most reps: ${h.value} (was ${h.previous})`;
      if (h.unit === 'bodyweight' && (h.at ?? 0) < 0)
        return `Most reps at ${formatLoad(h.at ?? 0, h.unit)} or less assistance: ${h.value} (was ${h.previous})`;
      return `Most reps at ${formatLoad(h.at ?? 0, h.unit)}+: ${h.value} (was ${h.previous})`;
  }
}

// ───────────────────────── Records summary (Progress tab) ─────────────────────────

export const REP_COLUMNS = [1, 3, 5, 8, 10, 12];

export interface RecordEntry {
  /** A total load (or reps, for mostReps). */
  value: number;
  reps: number;
  /** The set's reps were per side. */
  perSide: boolean;
  workoutId: string;
  startedAt: number;
}

export interface ExerciseRecords {
  heaviest: RecordEntry | null;
  /** kg exercises only. */
  bestE1rm: RecordEntry | null;
  /** Most reps in one set (value = reps), at any load. */
  mostReps: RecordEntry | null;
  /** Best weight/level lifted for at least N reps, for each N in REP_COLUMNS (null = never). */
  repMax: { reps: number; best: RecordEntry | null }[];
}

/**
 * All-time bests for one unit of an exercise. Ties go to the first time it was achieved, except
 * the heaviest bodyweight set, where a tie on added weight goes to more reps (otherwise every
 * plain bodyweight set ties at 0 and the "best" would just be the first set ever).
 */
export function summarizeRecords(history: SetHistoryRow[], unit: LoadType): ExerciseRecords {
  const sets = history.filter((s) => s.load_type === unit);
  const entry = (s: SetHistoryRow, value: number): RecordEntry => ({
    value,
    reps: s.reps,
    perSide: !!s.per_side,
    workoutId: s.workout_id,
    startedAt: s.started_at,
  });
  let heaviest: RecordEntry | null = null;
  let bestE1rm: RecordEntry | null = null;
  let mostReps: RecordEntry | null = null;
  const repMax = REP_COLUMNS.map((reps) => ({ reps, best: null as RecordEntry | null }));

  for (const s of sets) {
    const load = setLoad(s);
    const tieOnMoreReps = unit === 'bodyweight' && heaviest && Math.abs(load - heaviest.value) < EPS && s.reps > heaviest.reps;
    if (!heaviest || load > heaviest.value + EPS || tieOnMoreReps) heaviest = entry(s, load);
    if (unit === 'weight') {
      const e = e1rm(load, s.reps);
      if (!bestE1rm || e > bestE1rm.value + EPS) bestE1rm = entry(s, e);
    }
    if (!mostReps || s.reps > mostReps.value) mostReps = entry(s, s.reps);
    for (const col of repMax) {
      if (s.reps >= col.reps && (!col.best || load > col.best.value + EPS)) col.best = entry(s, load);
    }
  }
  return { heaviest, bestE1rm, mostReps, repMax };
}

// ───────────────────────── Loading (uses repo functions, no SQL here) ─────────────────────────

/** Record hits for the sets in the given workouts, keyed by set id. */
export async function recordsForWorkouts(db: SQLiteDatabase, workoutIds: string[]): Promise<Map<string, PrHit[]>> {
  const wanted = new Set(workoutIds);
  const out = new Map<string, PrHit[]>();
  for (const exerciseId of await listExercisesInWorkouts(db, workoutIds)) {
    const history = await listExerciseSetHistory(db, exerciseId);
    const inWanted = new Set(history.filter((s) => wanted.has(s.workout_id)).map((s) => s.id));
    for (const [setId, hits] of findRecords(history)) if (inWanted.has(setId)) out.set(setId, hits);
  }
  return out;
}

/** Number of record-setting sets per workout (a set with several kinds of record counts once). */
export async function countRecordsByWorkout(db: SQLiteDatabase, workoutIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (workoutIds.length === 0) return counts;
  const wanted = new Set(workoutIds);
  for (const exerciseId of await listExercisesInWorkouts(db, workoutIds)) {
    const history = await listExerciseSetHistory(db, exerciseId);
    const records = findRecords(history);
    for (const s of history) {
      if (wanted.has(s.workout_id) && records.has(s.id)) counts.set(s.workout_id, (counts.get(s.workout_id) ?? 0) + 1);
    }
  }
  return counts;
}
