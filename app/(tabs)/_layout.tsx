import React from 'react';
import { router, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, View, type ColorValue } from 'react-native';
import { useTheme } from '../../src/theme';
import { useUpdateAvailable } from '../../src/lib/updates';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

// Tab colours always come from the theme as strings; ColorValue also allows numbers, which Ionicons rejects.
const icon =
  (name: IconName) =>
  ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} color={color as string} size={size} />;

/**
 * Settings entry: a plain dim gear, same colour as the inactive tab icons, so it doesn't compete with
 * the content. A small accent dot on it means a newer app version is out (lib/updates.ts).
 */
function SettingsButton() {
  const { colors } = useTheme();
  const update = useUpdateAvailable();
  return (
    <Pressable
      onPress={() => router.push('/settings')}
      hitSlop={12}
      accessibilityLabel={update ? `Settings, version ${update} available` : 'Settings'}
      style={({ pressed }) => ({ marginRight: 16, opacity: pressed ? 0.5 : 1 })}
    >
      <Ionicons name="settings-outline" size={20} color={colors.textFaint} />
      {update ? (
        <View
          style={{
            position: 'absolute',
            top: -2,
            right: -3,
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: colors.accent,
            borderWidth: 1.5,
            borderColor: colors.bg,
          }}
        />
      ) : null}
    </Pressable>
  );
}

export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerTintColor: colors.text,
        headerShadowVisible: false,
        headerRight: () => <SettingsButton />,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textFaint,
        sceneStyle: { backgroundColor: colors.bg },
        // A quick cross-fade between tabs (the default is an instant swap, which felt stiff;
        // 'shift' was tried and the fade felt better)
        animation: 'fade',
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Train', tabBarIcon: icon('barbell-outline') }} />
      <Tabs.Screen name="routines" options={{ title: 'Routines', tabBarIcon: icon('list-outline') }} />
      <Tabs.Screen name="exercises" options={{ title: 'Exercises', tabBarIcon: icon('albums-outline') }} />
      <Tabs.Screen name="progress" options={{ title: 'Progress', tabBarIcon: icon('stats-chart-outline') }} />
    </Tabs>
  );
}
