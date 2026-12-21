import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import type * as IntentLauncherModule from 'expo-intent-launcher';
import { prefs } from './prefs';

/*
 * App updates from the GitHub Releases of the repo (Settings → "Check for updates").
 *
 * The release workflow (.github/workflows/release.yml) publishes each version tag (vX.Y.Z, equal to
 * app.json's version) with the APK attached. The app asks GitHub's public API for the latest
 * release, compares its version with the installed one, and if it's newer downloads the APK into
 * the cache folder (with progress) and hands it to Android's package installer. The installer
 * replaces the app in place and keeps its data, because every APK is signed with the same EAS key.
 *
 * Android asks once to allow "install unknown apps" for Workout Manager (REQUEST_INSTALL_PACKAGES
 * in app.json). The installer is opened with expo-intent-launcher, which is loaded lazily and never
 * in Expo Go (same rule as expo-notifications in restNotifications.ts). In Expo Go the APK link is
 * opened in the browser instead.
 *
 * Besides the button, the app checks quietly at most once a day when it starts (checkInBackground)
 * and puts a dot on the Settings gear when a newer version exists. It never downloads by itself.
 */

const REPO = 'ccerbusca/workout-manager';
const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const DAY_MS = 24 * 60 * 60 * 1000;
const APK_PREFIX = 'workout-manager-update-';

const IntentLauncher: typeof IntentLauncherModule | null = (() => {
  if (Platform.OS !== 'android' || isRunningInExpoGo()) return null;
  try {
    return require('expo-intent-launcher') as typeof IntentLauncherModule;
  } catch {
    return null;
  }
})();

export type Release = {
  /** "0.6.0" (the tag without the leading v). */
  version: string;
  tag: string;
  /** The release text from GitHub (may be empty). */
  notes: string;
  apkUrl: string;
  apkSize: number;
  publishedAt: string;
  pageUrl: string;
};

/** The installed app's version, from app.json ("0.5.0"). */
export const installedVersion = (): string => Constants.expoConfig?.version ?? '0.0.0';

/** Compares "1.2.10" with "v1.2.9" numerically: < 0, 0 or > 0. Anything after a '-' is ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export const isNewer = (r: Release): boolean => compareVersions(r.version, installedVersion()) > 0;

/** The latest published release with an APK. Throws an Error with a message fit to show the user. */
export async function fetchLatestRelease(): Promise<Release> {
  let res: Response;
  try {
    res = await fetch(LATEST_URL, { headers: { Accept: 'application/vnd.github+json' } });
  } catch {
    throw new Error("Couldn't reach GitHub. Check your internet connection.");
  }
  if (res.status === 404) throw new Error('No releases have been published yet.');
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests right now. Try again in a while.');
  if (!res.ok) throw new Error(`GitHub answered with an error (${res.status}). Try again later.`);
  const json = await res.json();
  const apk = (json.assets ?? []).find((a: { name?: string }) => a.name?.toLowerCase().endsWith('.apk'));
  if (!apk) throw new Error(`Release ${json.tag_name} has no APK attached.`);
  return {
    version: String(json.tag_name).replace(/^v/i, ''),
    tag: String(json.tag_name),
    // Plain text for the app: drop GitHub's auto-added "**Full Changelog**: <link>" line and bold markers
    notes: String(json.body ?? '')
      .split('\n')
      .filter((line) => !/full changelog/i.test(line))
      .join('\n')
      .replace(/\*\*/g, '')
      .trim(),
    apkUrl: apk.browser_download_url,
    apkSize: Number(apk.size) || 0,
    publishedAt: String(json.published_at ?? ''),
    pageUrl: String(json.html_url ?? `https://github.com/${REPO}/releases`),
  };
}

/* ---------- "Update available" flag, shared by the background check, Settings and the gear dot ---------- */

let available: string | null = (() => {
  const v = prefs.getUpdateAvailable();
  // Saved before this version was installed: not newer any more
  return v && compareVersions(v, installedVersion()) > 0 ? v : null;
})();
const listeners = new Set<() => void>();

function setAvailable(version: string | null) {
  prefs.setUpdateAvailable(version);
  if (version === available) return;
  available = version;
  listeners.forEach((l) => l());
}

/** The newer version found by the last check ("0.6.0"), or null. Re-renders when it changes. */
export function useUpdateAvailable(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => available,
  );
}

/** Records the result of a check (manual or background). */
export function recordCheck(latest: Release) {
  prefs.setUpdateCheckedAt(Date.now());
  setAvailable(isNewer(latest) ? latest.version : null);
}

/** At most once a day, quietly: errors are ignored and the next start tries again. */
export async function checkInBackground(): Promise<void> {
  if (Date.now() - prefs.getUpdateCheckedAt() < DAY_MS) return;
  try {
    recordCheck(await fetchLatestRelease());
  } catch {
    // offline, rate-limited, no release: nothing to show
  }
}

/* ---------- Download and install ---------- */

/** True when the app can download and open the installer itself (the real APK on Android). */
export const canInstallInApp = (): boolean => IntentLauncher != null;

export type Download = { promise: Promise<File>; cancel: () => void };

/** Downloads the release's APK into the cache folder; `onProgress` gets 0..1. */
export function downloadApk(release: Release, onProgress: (fraction: number) => void): Download {
  const file = new File(Paths.cache, `${APK_PREFIX}${release.tag}.apk`);
  if (file.exists) file.delete();
  const task = File.createDownloadTask(release.apkUrl, file, {
    onProgress: ({ bytesWritten, totalBytes }) => {
      const total = totalBytes > 0 ? totalBytes : release.apkSize;
      if (total > 0) onProgress(Math.min(1, bytesWritten / total));
    },
  });
  const promise = task.downloadAsync().then((f) => {
    if (!f) throw new Error('The download was interrupted.');
    return f;
  });
  return { promise, cancel: () => task.cancel() };
}

/** Opens Android's installer for a downloaded APK. Android may first ask to allow installs from this app. */
export async function openInstaller(file: File): Promise<void> {
  if (!IntentLauncher) throw new Error('Installing from the app only works in the installed APK.');
  // The installer can't read the app's private files; a content:// link from Expo's file provider
  // with read permission (FLAG_GRANT_READ_URI_PERMISSION = 1) lets it
  const uri = await getContentUriAsync(file.uri);
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: uri,
    type: 'application/vnd.android.package-archive',
    flags: 1,
  });
}

/** Deletes downloaded update APKs left in the cache (they're ~100 MB). Called on app start. */
export function deleteDownloadedApks(): void {
  try {
    for (const item of new Directory(Paths.cache).list()) {
      if (item instanceof File && item.name.startsWith(APK_PREFIX)) item.delete();
    }
  } catch {
    // Not important: the system clears the cache folder when space runs low
  }
}
