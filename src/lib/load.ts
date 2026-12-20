import type { Equipment, ExerciseSetup, LoadType, SetSetup } from '../db/types';
import { formatDayMonth, formatLoad, formatWeight } from './format';

/*
 * What a typed weight means, by equipment (the user types what's easy to remember at the gym):
 *   barbell        plates on one side     total = bar + 2 × weight
 *   fixed_barbell  the whole bar (EZ…)    total = weight
 *   dumbbells      one of the pair        total = 2 × weight, or 1 × when one side at a time
 *   dumbbell       one, in both hands     total = weight
 *   machine / none the stack              total = weight
 * Levels and bodyweight sets are never converted. Reps on a one-side-at-a-time set are per side,
 * so its volume counts both sides.
 *
 * Totals are what volume, charts, est. 1RM and records use. The SQL in repo.ts (SET_LOAD) mirrors
 * setLoad: change both together.
 */

export const EQUIPMENT: { value: Equipment; label: string; hint: string }[] = [
  { value: 'barbell', label: 'Barbell', hint: 'Enter the weight on one side of the bar. The bar weight, if set, is added for the total.' },
  { value: 'fixed_barbell', label: 'Fixed / Raw', hint: 'Enter the full weight. Use it for fixed and EZ bars, or when you add up the total yourself.' },
  { value: 'dumbbells', label: 'Dumbbells', hint: 'Enter the weight of one dumbbell, not the pair.' },
  { value: 'dumbbell', label: 'One dumbbell', hint: 'Enter the weight of the dumbbell you hold.' },
  { value: 'machine', label: 'Machine / cable', hint: 'Enter the weight shown on the stack, or the level.' },
  { value: 'bodyweight', label: 'Bodyweight', hint: 'Enter any extra weight you add. Use a negative number for assistance.' },
];

export const equipmentLabel = (e: Equipment | null) => EQUIPMENT.find((x) => x.value === e)?.label ?? null;

/** Multiplier from the typed weight to the total (before the bar). */
function factor(equipment: Equipment | null, perSide: number): number {
  if (equipment === 'barbell') return 2;
  if (equipment === 'dumbbells') return perSide ? 1 : 2;
  return 1;
}

/** The total load of one rep of this set, in its unit (kg for kg sets). */
export function setLoad(s: Pick<SetSetup, 'weight' | 'load_type' | 'equipment' | 'bar_weight' | 'per_side'>): number {
  if (s.load_type !== 'weight') return s.weight;
  return (s.equipment === 'barbell' ? s.bar_weight ?? 0 : 0) + factor(s.equipment, s.per_side) * s.weight;
}

/** Reps across both sides for one-side-at-a-time sets (volume, total reps). */
export const totalReps = (s: Pick<SetSetup, 'reps' | 'per_side'>) => s.reps * (s.per_side ? 2 : 1);

/** True when the total differs from what was typed, so it's worth showing next to it. */
export const hasTotal = (s: Pick<SetSetup, 'load_type' | 'equipment' | 'per_side'>) =>
  s.load_type === 'weight' && (s.equipment === 'barbell' || (s.equipment === 'dumbbells' && !s.per_side));

/** The typed weight with what it means: "15 kg/side", "2 × 16 kg", "level 7", "BW +10 kg". */
export function formatTyped(s: Pick<SetSetup, 'weight' | 'load_type' | 'equipment' | 'per_side'>): string {
  if (s.load_type === 'weight') {
    if (s.equipment === 'barbell') return `${formatWeight(s.weight)} kg/side`;
    if (s.equipment === 'dumbbells' && !s.per_side) return `2 × ${formatWeight(s.weight)} kg`;
  }
  return formatLoad(s.weight, s.load_type);
}

/** "× 8", or "× 8/side" when reps are per side. */
export const formatReps = (s: Pick<SetSetup, 'reps' | 'per_side'>) => `× ${s.reps}${s.per_side ? '/side' : ''}`;

/** A whole set: "15 kg/side × 8", "2 × 16 kg × 10", "45 kg × 10/side". */
export const formatSet = (s: SetSetup) => `${formatTyped(s)} ${formatReps(s)}`;

/** The total, when it differs from the typed weight: "50 kg". Null otherwise. */
export const formatTotal = (s: SetSetup) => (hasTotal(s) ? formatLoad(setLoad(s), 'weight') : null);

/** Copies an exercise's setup onto a new set (what addSet stores). */
export const setupForSet = (e: ExerciseSetup) => ({
  equipment: e.equipment,
  bar_weight: e.equipment === 'barbell' ? e.bar_weight : null,
  per_side: e.unilateral ? 1 : 0,
});

/**
 * The unit an equipment implies. Barbells and dumbbells are kg, bodyweight is bodyweight; a
 * machine keeps kg or level (switchable), and "not set" keeps whatever it was.
 */
export function unitForEquipment(equipment: Equipment | null, current: LoadType): LoadType {
  if (equipment === 'bodyweight') return 'bodyweight';
  if (equipment === 'machine') return current === 'level' ? 'level' : 'weight';
  if (equipment == null) return current;
  return 'weight';
}

/** Units offered by the workout screen's switch for this equipment (just one = no switch). */
export function unitOptions(equipment: Equipment | null): LoadType[] {
  if (equipment === 'machine') return ['weight', 'level'];
  if (equipment == null) return ['weight', 'level', 'bodyweight'];
  return [unitForEquipment(equipment, 'weight')];
}

/**
 * One-line summary of a past session for an exercise:
 * "26 Jun · 3 sets · best 15 kg/side × 8", or "4 Jun · 1 set · level 3 × 6".
 * "Best" is the heaviest set by total (most reps on a tie), preferring sets in `unit` if any.
 */
export function formatSessionSummary(startedAt: number, sets: SetSetup[], unit: LoadType): string {
  const pool = sets.some((s) => s.load_type === unit) ? sets.filter((s) => s.load_type === unit) : sets;
  const best = pool.reduce((x, y) => {
    const lx = setLoad(x);
    const ly = setLoad(y);
    return ly > lx || (ly === lx && y.reps > x.reps) ? y : x;
  }, pool[0]);
  const count = `${sets.length} set${sets.length === 1 ? '' : 's'}`;
  const top = best ? `${sets.length > 1 ? 'best ' : ''}${formatSet(best)}` : '';
  return [formatDayMonth(startedAt), count, top].filter(Boolean).join(' · ');
}
