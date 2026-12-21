import React, { useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { File } from 'expo-file-system';
import {
  canInstallInApp,
  type Download,
  downloadApk,
  fetchLatestRelease,
  installedVersion,
  isNewer,
  openInstaller,
  recordCheck,
  type Release,
  useUpdateAvailable,
} from '../lib/updates';
import { radius, space, useTheme } from '../theme';
import { Dialog } from './Dialog';
import { Button } from './ui';

type State =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'error'; message: string }
  | { kind: 'available'; release: Release }
  | { kind: 'downloading'; release: Release; progress: number }
  | { kind: 'ready'; release: Release; file: File };

const mb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

/**
 * Settings → "App updates": check GitHub for a newer version, then download it with progress and
 * open Android's installer (or, in Expo Go, open the APK link in the browser). See lib/updates.ts.
 */
export function UpdateSection() {
  const { colors, font } = useTheme();
  const [state, setState] = useState<State>({ kind: 'idle' });
  const download = useRef<Download | null>(null);
  const flagged = useUpdateAvailable();

  const check = async () => {
    setState({ kind: 'checking' });
    try {
      const latest = await fetchLatestRelease();
      recordCheck(latest);
      setState(isNewer(latest) ? { kind: 'available', release: latest } : { kind: 'current' });
    } catch (e) {
      setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  // The background check found something: load its details right away
  useEffect(() => {
    if (flagged) check();
  }, []);

  // Leaving Settings mid-download stops it
  useEffect(() => () => download.current?.cancel(), []);

  const install = async (file: File) => {
    try {
      await openInstaller(file);
    } catch (e) {
      Dialog.alert("Couldn't open the installer", e instanceof Error ? e.message : String(e), [{ text: 'OK' }]);
    }
  };

  const startDownload = async (release: Release) => {
    if (!canInstallInApp()) {
      // Expo Go: let the browser download it
      Linking.openURL(release.apkUrl);
      return;
    }
    setState({ kind: 'downloading', release, progress: 0 });
    const d = downloadApk(release, (progress) =>
      setState((s) => (s.kind === 'downloading' ? { ...s, progress } : s)),
    );
    download.current = d;
    try {
      const file = await d.promise;
      setState({ kind: 'ready', release, file });
      await install(file);
    } catch (e) {
      // Cancelled by the user: back to the offer, without an error
      setState((s) =>
        s.kind === 'available'
          ? s
          : { kind: 'error', message: `The download failed. ${e instanceof Error ? e.message : ''}`.trim() },
      );
    } finally {
      download.current = null;
    }
  };

  const cancel = () => {
    if (state.kind !== 'downloading') return;
    setState({ kind: 'available', release: state.release });
    download.current?.cancel();
  };

  const status = (() => {
    switch (state.kind) {
      case 'checking':
        return 'Checking for updates…';
      case 'current':
        return "You're on the latest version.";
      case 'error':
        return state.message;
      case 'available':
      case 'downloading':
      case 'ready':
        return `Version ${state.release.version} is available.`;
      default:
        return flagged ? `Version ${flagged} is available.` : 'Updates come from the GitHub releases.';
    }
  })();
  const hasUpdate = state.kind === 'available' || state.kind === 'downloading' || state.kind === 'ready';

  return (
    <View
      style={{
        gap: space.md,
        padding: space.lg,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: hasUpdate ? colors.accent : colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Ionicons name={hasUpdate ? 'arrow-up-circle-outline' : 'phone-portrait-outline'} size={22} color={colors.accent} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[font.body, { fontWeight: '700' }]}>Version {installedVersion()}</Text>
          <Text style={[font.small, state.kind === 'error' && { color: colors.danger }]}>{status}</Text>
        </View>
      </View>

      {hasUpdate && state.release.notes ? (
        <Text style={[font.small, { color: colors.textDim }]} numberOfLines={8}>
          {state.release.notes}
        </Text>
      ) : null}

      {state.kind === 'downloading' ? (
        <View style={{ gap: space.sm }}>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.surfaceAlt, overflow: 'hidden' }}>
            <View style={{ height: 6, width: `${Math.round(state.progress * 100)}%`, backgroundColor: colors.accent }} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={font.small}>
              Downloading… {Math.round(state.progress * 100)}% of {mb(state.release.apkSize)}
            </Text>
            <Button title="Cancel" variant="ghost" onPress={cancel} />
          </View>
        </View>
      ) : state.kind === 'available' ? (
        <View style={{ gap: space.sm }}>
          <Button
            title={canInstallInApp() ? `Download and install (${mb(state.release.apkSize)})` : 'Open download link'}
            onPress={() => startDownload(state.release)}
          />
          <Text style={font.small}>
            Your workouts are kept: the update installs over this app. The first time, Android asks you to allow
            installing apps from Workout Manager.
          </Text>
        </View>
      ) : state.kind === 'ready' ? (
        <View style={{ gap: space.sm }}>
          <Button title="Install" onPress={() => install(state.file)} />
          <Text style={font.small}>
            If Android sent you to its settings to allow installs, turn it on, come back and tap Install again.
          </Text>
        </View>
      ) : (
        <Button
          title={state.kind === 'checking' ? 'Checking…' : 'Check for updates'}
          variant="secondary"
          disabled={state.kind === 'checking'}
          onPress={check}
        />
      )}
    </View>
  );
}
