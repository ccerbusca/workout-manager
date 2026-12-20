import React, { useState } from 'react';
import { Pressable, Switch, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { Equipment, ExerciseSetup, LoadType } from '../db/types';
import { formatWeight, parseNumber } from '../lib/format';
import { EQUIPMENT } from '../lib/load';
import { radius, space, useTheme } from '../theme';
import { Segmented } from './ui';

/*
 * The exercise setup fields (Exercises tab add/edit forms and the logging screen's cog panel).
 *
 * Icon tiles won a trial against a settings list with a bottom sheet (21 Dec 2026).
 *
 * 'dumbbell' (one) and 'dumbbells' (a pair) show as one "Dumbbells" choice with a One / Pair switch.
 */

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

export const UNIT_LABEL: Record<LoadType, string> = { weight: 'kg', level: 'Level', bodyweight: 'Bodyweight' };

/** The kg / level choice, shown as a row when the equipment allows more than one unit. */
export type UnitChoice = { options: LoadType[]; value: LoadType; onChange: (u: LoadType) => void };

type Props = { value: ExerciseSetup; onChange: (v: ExerciseSetup) => void; unit?: UnitChoice };

const isDumbbell = (e: Equipment | null) => e === 'dumbbell' || e === 'dumbbells';

/** The choices as shown: one per equipment, dumbbells merged, plus "Not set". */
type Choice = { value: Equipment | null; label: string; icon: IconName; hint: string };
const hintOf = (e: Equipment) => EQUIPMENT.find((x) => x.value === e)?.hint ?? '';
const CHOICES: Choice[] = [
  { value: 'barbell', label: 'Barbell', icon: 'weight-lifter', hint: hintOf('barbell') },
  { value: 'dumbbells', label: 'Dumbbells', icon: 'dumbbell', hint: 'Enter the weight of one dumbbell.' },
  { value: 'machine', label: 'Machine', icon: 'seat-recline-normal', hint: hintOf('machine') },
  { value: 'bodyweight', label: 'Bodyweight', icon: 'human-handsup', hint: hintOf('bodyweight') },
  { value: 'fixed_barbell', label: 'Fixed / Raw', icon: 'weight-kilogram', hint: hintOf('fixed_barbell') },
  { value: null, label: 'Not set', icon: 'circle-off-outline', hint: 'The weight is used as you enter it.' },
];
const choiceOf = (e: Equipment | null) => CHOICES.find((c) => (isDumbbell(e) ? c.value === 'dumbbells' : c.value === e))!;

/** A 3×2 grid of icon tiles, with the chosen equipment's hint and options in a tinted block under it. */
export function EquipmentFields({ value, onChange, unit }: Props) {
  const { colors, font } = useTheme();
  const selected = choiceOf(value.equipment);
  const hint = value.equipment ? hintOf(value.equipment) : selected.hint;

  return (
    <View style={{ gap: space.sm }}>
      <Text style={font.dim}>Equipment</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
        {CHOICES.map((c) => {
          const active = c === selected;
          return (
            <Pressable
              key={c.label}
              onPress={() => onChange({ ...value, equipment: c.value })}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => ({
                // three per row; the gaps take the rest
                flexBasis: '31%',
                flexGrow: 1,
                alignItems: 'center',
                gap: 4,
                paddingVertical: space.sm + 2,
                borderRadius: radius.md,
                borderWidth: active ? 1.5 : 1,
                borderColor: active ? colors.accent : colors.border,
                backgroundColor: active ? colors.surfaceAlt : 'transparent',
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <MaterialCommunityIcons name={c.icon} size={22} color={active ? colors.accent : colors.textDim} />
              <Text style={{ color: active ? colors.text : colors.textDim, fontSize: 12, fontWeight: '700' }} numberOfLines={1}>
                {c.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* The chosen equipment's options, grouped so they read as part of the choice */}
      <Animated.View
        key={selected.label}
        entering={FadeIn.duration(160)}
        style={{ backgroundColor: colors.surfaceAlt, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.xs }}
      >
        <Text style={[font.small, { paddingVertical: space.xs }]}>{hint}</Text>
        <SetupRows value={value} onChange={onChange} unit={unit} />
      </Animated.View>
    </View>
  );
}

/** One / Pair (dumbbells), bar weight (barbell), kg or level (when there's a choice), and one side at a time. */
function SetupRows({ value, onChange, unit }: Props) {
  const { colors, font } = useTheme();
  // The bar weight is edited as text so "17,5" or an empty field can be typed freely
  const [barText, setBarText] = useState(value.bar_weight != null ? formatWeight(value.bar_weight) : '');

  const rows: { label: string; control: React.ReactNode }[] = [];
  if (isDumbbell(value.equipment)) {
    rows.push({
      label: 'Dumbbells',
      control: (
        <Segmented
          options={[
            { value: 'dumbbell', label: 'One' },
            { value: 'dumbbells', label: 'Pair' },
          ]}
          value={value.equipment as 'dumbbell' | 'dumbbells'}
          onChange={(v) => onChange({ ...value, equipment: v })}
          compact
        />
      ),
    });
  }
  if (value.equipment === 'barbell') {
    rows.push({
      label: 'Bar weight',
      control: (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            borderRadius: radius.sm,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.bg,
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
            placeholder="0"
            placeholderTextColor={colors.textFaint}
            selectionColor={colors.accent}
            keyboardType="decimal-pad"
            accessibilityLabel="Bar weight in kilograms. Leave empty to count plates only."
            style={[font.body, { width: 48, textAlign: 'right', paddingVertical: 6, fontWeight: '700' }]}
          />
          <Text style={[font.dim, { marginLeft: 4 }]}>kg</Text>
        </View>
      ),
    });
  }
  if (unit && unit.options.length > 1) {
    rows.push({
      label: 'Log unit',
      control: (
        <Segmented options={unit.options.map((u) => ({ value: u, label: UNIT_LABEL[u] }))} value={unit.value} onChange={unit.onChange} compact />
      ),
    });
  }
  rows.push({
    label: 'One side at a time',
    control: (
      <Switch
        style={{ transform: [{ scale: 0.85 }], marginVertical: -6 }}
        value={!!value.unilateral}
        onValueChange={(on) => onChange({ ...value, unilateral: on ? 1 : 0 })}
        trackColor={{ false: colors.border, true: colors.accent }}
        thumbColor={colors.text}
        ios_backgroundColor={colors.border}
      />
    ),
  });

  return (
    <>
      {rows.map((r, i) => (
        <View
          key={r.label}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: space.md,
            minHeight: 44,
            paddingVertical: space.xs,
            borderTopWidth: i > 0 ? 1 : 0,
            borderTopColor: colors.border,
          }}
        >
          <Text style={[font.body, { flexShrink: 1 }]} numberOfLines={1}>
            {r.label}
          </Text>
          {r.control}
        </View>
      ))}
    </>
  );
}
