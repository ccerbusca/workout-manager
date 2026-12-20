import React, { useState } from 'react';
import { View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { exerciseHasSets, setExerciseSetup } from '../db/repo';
import type { ExerciseSetup, LoadType } from '../db/types';
import { formatWeight } from '../lib/format';
import { equipmentLabel, unitForEquipment, unitOptions } from '../lib/load';
import { space } from '../theme';
import { Dialog } from './Dialog';
import { EquipmentFields } from './EquipmentFields';
import { Button } from './ui';

/** "Barbell · 20 kg bar · one side", "Machine / cable · levels", "Equipment not set". */
export function setupSummary(e: ExerciseSetup & { load_type: LoadType }): string {
  return [
    equipmentLabel(e.equipment) ?? 'Equipment not set',
    e.equipment === 'barbell' && e.bar_weight != null ? `${formatWeight(e.bar_weight)} kg bar` : null,
    e.load_type === 'level' ? 'levels' : null,
    e.unilateral ? 'one side at a time' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The logging screen's exercise settings (the cog on the weight/reps card): equipment, bar weight,
 * one side at a time, and kg or level for machines. Works on a draft that's saved with Save; if the
 * exercise already has logged sets, asks whether the new setup applies to them too, like the
 * Exercises tab's edit form. Mounted only while open, so it starts from the saved setup each time.
 */
export function ExerciseSetupPanel(props: {
  exerciseId: string;
  exercise: ExerciseSetup & { load_type: LoadType };
  /** Called with true after saving, false on Cancel or when nothing changed. */
  onDone: (saved: boolean) => void;
}) {
  const db = useSQLiteContext();
  const { exercise: e } = props;
  const [draft, setDraft] = useState<ExerciseSetup>({ equipment: e.equipment, unilateral: e.unilateral, bar_weight: e.bar_weight });
  const [unitChoice, setUnitChoice] = useState<LoadType>(e.load_type);
  const options = unitOptions(draft.equipment);
  const unit = unitForEquipment(draft.equipment, unitChoice);

  const save = async () => {
    const changed =
      draft.equipment !== e.equipment ||
      !!draft.unilateral !== !!e.unilateral ||
      (draft.equipment === 'barbell' && (draft.bar_weight ?? null) !== (e.bar_weight ?? null)) ||
      unit !== e.load_type;
    if (!changed) return props.onDone(false);
    const commit = async (applyToLoggedSets: boolean) => {
      await setExerciseSetup(db, props.exerciseId, draft, unit, applyToLoggedSets);
      props.onDone(true);
    };
    // A unit change alone never touches logged sets, so only ask about the rest of the setup
    const setupChanged = draft.equipment !== e.equipment || !!draft.unilateral !== !!e.unilateral || draft.bar_weight !== e.bar_weight;
    if (setupChanged && (await exerciseHasSets(db, props.exerciseId))) {
      Dialog.alert(
        'Apply to logged sets too?',
        'Sets you already logged (today and before) keep the setup they were done with. Apply the new setup to them as well if they were done the same way.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Only new sets', onPress: () => commit(false) },
          { text: 'All sets', onPress: () => commit(true) },
        ],
      );
      return;
    }
    await commit(false);
  };

  return (
    <View style={{ gap: space.md }}>
      {/* kg / level is shown among the equipment's own rows */}
      <EquipmentFields value={draft} onChange={setDraft} unit={{ options, value: unit, onChange: setUnitChoice }} />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button title="Save" onPress={save} style={{ flex: 1 }} />
        <Button title="Cancel" variant="secondary" onPress={() => props.onDone(false)} style={{ flex: 1 }} />
      </View>
    </View>
  );
}
