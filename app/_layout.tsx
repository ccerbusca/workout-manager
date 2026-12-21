import React, { useEffect, useMemo } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SQLiteProvider, type SQLiteDatabase } from 'expo-sqlite';
import { migrate } from '../src/db/migrations';
import { seedIfEmpty } from '../src/db/repo';
import { ThemeProvider, useTheme } from '../src/theme';
import { DialogHost } from '../src/components/Dialog';
import { OverlayHost } from '../src/components/Overlay';
import { RestTimerProvider } from '../src/lib/restTimer';
import { checkInBackground, deleteDownloadedApks } from '../src/lib/updates';

async function initDb(db: SQLiteDatabase) {
  await migrate(db);
  await seedIfEmpty(db);
}

export default function RootLayout() {
  return (
    // Needed for drag-and-drop (react-native-sortables uses gesture-handler)
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider>
        <SQLiteProvider databaseName="workouts.db" onInit={initDb}>
          <RestTimerProvider>
            <ThemedApp />
          </RestTimerProvider>
        </SQLiteProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

/** Everything that reads the theme has to sit inside <ThemeProvider>, so it lives here. */
function ThemedApp() {
  const { colors, dark } = useTheme();

  // Updates: drop an APK left over from the last update, and check GitHub at most once a day
  useEffect(() => {
    deleteDownloadedApks();
    checkInBackground();
  }, []);
  // React Navigation keeps its own colours (screen background during transitions, etc.)
  const navigationTheme = useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accent,
        background: colors.bg,
        card: colors.surface,
        text: colors.text,
        border: colors.border,
        notification: colors.accent,
      },
    };
  }, [colors, dark]);

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="routine/[id]" options={{ title: 'Edit routine' }} />
        <Stack.Screen name="workout/[id]" options={{ title: 'Workout' }} />
        <Stack.Screen name="log/[workoutId]/[exerciseId]" options={{ title: 'Exercise' }} />
        <Stack.Screen name="history" options={{ title: 'History' }} />
        <Stack.Screen name="consistency" options={{ title: 'Consistency' }} />
        <Stack.Screen name="muscles" options={{ title: 'Muscle balance' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      </Stack>
      {/* Same-window overlay above the navigator (used by the Progress exercise dropdown) */}
      <OverlayHost />
      <DialogHost />
    </NavigationThemeProvider>
  );
}
