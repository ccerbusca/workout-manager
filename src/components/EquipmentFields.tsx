import React, { useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import type { ExerciseSetup } from '../db/types';
import { formatWeight, parseNumber } from '../lib/format';
import { EQUIPMENT } from '../lib/load';
import { radius, space, useTheme } from '../theme';
import { FilterChip } from './FilterChip';

/**
 * The setup part of the exercise add/edit forms: what it's done with (chips, with a hint about
 * what to type), "One side at a time", and the bar weight for a loadable barbell.
 */
export function EquipmentFields(props: { value: ExerciseSetup; onChange: (v: ExerciseSetup) => void }) {
  const { colors, font } = useTheme();
  const { value, onChange } = props;
  // The bar weight is edited as text so "17,5" or an empty field can be typed freely
  const [barText, setBarText] = useState(value.bar_weight != null ? formatWeight(value.bar_weight) : '');
  const hint = EQUIPMENT.find((x) => x.value === value.equipment)?.hint ?? 'Pick what it is done with, so totals and volume are right';

  return (
    <View style={{ gap: space.sm }}>
      <Text style={font.dim}>Equipment</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
        {EQUIPMENT.map((e) => (
          <FilterChip
            key={e.value}
            label={e.label}
            active={value.equipment === e.value}
            // Tapping the selected one clears it ("not set" = weight as typed)
            onPress={() => onChange({ ...value, equipment: value.equipment === e.value ? null : e.value })}
          />
        ))}
      </View>
      <Text style={font.small}>{hint}</Text>

      {value.equipment === 'barbell' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[font.body, { fontWeight: '700' }]}>Bar weight</Text>
            <Text style={font.small}>Added to both sides for the total. Leave empty to count plates only.</Text>
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              borderRadius: radius.sm,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surfaceAlt,
              paddingHorizontal: space.sm,
            }}
          >
            <TextInput
              value={barText}
              onChangeText={(t) => {
                setBarText(t);
                const kg = parseNumber(t);
                onChange({ ...value, bar_weight: kg != null && kg > 0 ? kg : null });
              }}
              placeholder="—"
              placeholderTextColor={colors.textFaint}
              selectionColor={colors.accent}
              keyboardType="decimal-pad"
              accessibilityLabel="Bar weight in kilograms"
              style={[font.body, { width: 48, textAlign: 'right', paddingVertical: 8, fontWeight: '700' }]}
            />
            <Text style={[font.dim, { marginLeft: 4 }]}>kg</Text>
          </View>
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[font.body, { fontWeight: '700' }]}>One side at a time</Text>
          <Text style={font.small}>Reps are per arm or leg, e.g. preacher curls. Volume counts both sides.</Text>
        </View>
        <Switch
          value={!!value.unilateral}
          onValueChange={(on) => onChange({ ...value, unilateral: on ? 1 : 0 })}
          trackColor={{ false: colors.surfaceAlt, true: colors.accent }}
          thumbColor={colors.text}
          ios_backgroundColor={colors.surfaceAlt}
        />
      </View>
    </View>
  );
}
