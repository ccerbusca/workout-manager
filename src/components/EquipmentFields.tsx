import React, { useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import type { Equipment, ExerciseSetup } from '../db/types';
import { formatWeight, parseNumber } from '../lib/format';
import { EQUIPMENT } from '../lib/load';
import { radius, space, useTheme } from '../theme';
import { FilterChip } from './FilterChip';
import { Segmented } from './ui';

// 'dumbbell' (one) and 'dumbbells' (a pair) share one chip, with a One / Pair choice under it
const isDumbbell = (e: Equipment | null) => e === 'dumbbell' || e === 'dumbbells';
const CHIPS = EQUIPMENT.filter((e) => e.value !== 'dumbbell');

/**
 * The setup part of the exercise add/edit forms: what it's done with (chips, with a hint about
 * what to type), "One side at a time", and the bar weight for a loadable barbell.
 */
export function EquipmentFields(props: { value: ExerciseSetup; onChange: (v: ExerciseSetup) => void }) {
  const { colors, font } = useTheme();
  const { value, onChange } = props;
  // The bar weight is edited as text so "17,5" or an empty field can be typed freely
  const [barText, setBarText] = useState(value.bar_weight != null ? formatWeight(value.bar_weight) : '');
  const hint = EQUIPMENT.find((x) => x.value === value.equipment)?.hint;

  return (
    <View style={{ gap: space.sm }}>
      <Text style={font.dim}>Equipment</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
        {CHIPS.map((e) => {
          const active = e.value === 'dumbbells' ? isDumbbell(value.equipment) : value.equipment === e.value;
          return (
            <FilterChip
              key={e.value}
              label={e.label}
              active={active}
              // Tapping the selected one clears it ("not set" = weight as typed)
              onPress={() => onChange({ ...value, equipment: active ? null : e.value })}
            />
          );
        })}
      </View>
      {isDumbbell(value.equipment) ? (
        <Segmented
          options={[
            { value: 'dumbbell', label: 'One' },
            { value: 'dumbbells', label: 'Pair' },
          ]}
          value={value.equipment as 'dumbbell' | 'dumbbells'}
          onChange={(v) => onChange({ ...value, equipment: v })}
        />
      ) : null}
      {hint ? <Text style={font.small}>{hint}</Text> : null}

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

      {/* One compact line: reps are per arm or leg (e.g. preacher curls); volume counts both sides */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Text style={[font.body, { flex: 1 }]} numberOfLines={1}>
          <Text style={{ fontWeight: '700' }}>One side at a time</Text>
          <Text style={font.small}>  reps per arm/leg</Text>
        </Text>
        <Switch
          style={{ transform: [{ scale: 0.85 }], marginVertical: -6 }}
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
