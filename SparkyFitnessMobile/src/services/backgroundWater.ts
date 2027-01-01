import { AppState } from 'react-native';
import BackgroundWaterModule from '../../modules/background-water';
import type { WaterContainer } from '../types/measurements';
import { normalizeUrl } from '../utils/serverUrl';
import {
  WATER_UNIT_LABELS,
  formatVolumeForUnit,
  getServingVolume,
  volumeFromMl,
} from '../utils/unitConversions';
import { addLog } from './LogService';
import { setNativeMedicationActiveUser } from './medicationNativeBridge';
import { getAuthHeaders } from './api/authService';
import { getActiveServerConfig, proxyHeadersToRecord } from './storage';

/** What the native "Log water" shortcut needs to log a drink with the app closed. */
export interface BackgroundWaterConfig {
  /**
   * The saved server this login belongs to. The native medication reminder
   * handler logs a button press only for a reminder stamped with the same id.
   */
  serverId: string;
  baseUrl: string;
  headers: Record<string, string>;
  /** Absent when the user has no water container yet; water actions then ask for one. */
  containerId?: number;
  containerName?: string;
  volumeLabel?: string | null;
  /** The unit a weight is spoken or typed in; the server always stores kg. */
  weightUnit: 'kg' | 'lbs';
}

type BackgroundWaterContainer = Pick<
  WaterContainer,
  | 'id'
  | 'name'
  | 'volume'
  | 'unit'
  | 'servings_per_container'
  | 'linked_food_id'
>;

/** What one drink holds, in the container's own unit, e.g. "16 oz". */
export function drinkVolumeLabel(
  container: BackgroundWaterContainer
): string | null {
  // Volumes are stored in millilitres and divided into servings; a container
  // linked to a food has no volume of its own.
  const ml = getServingVolume(container);
  if (!ml || ml <= 0) return null;
  const unit = container.unit;
  return `${formatVolumeForUnit(volumeFromMl(ml, unit), unit)} ${WATER_UNIT_LABELS[unit] ?? unit}`;
}

export function buildBackgroundWaterConfig(
  server: Awaited<ReturnType<typeof getActiveServerConfig>>,
  container: BackgroundWaterContainer | undefined,
  weightUnit: 'kg' | 'lbs' = 'kg'
): BackgroundWaterConfig | null {
  if (!server) return null;
  const baseUrl = normalizeUrl(server.url);
  // The app refuses plain HTTP outside development; the shortcut must too.
  if (!__DEV__ && baseUrl.toLowerCase().startsWith('http://')) return null;
  return {
    serverId: server.id,
    baseUrl,
    headers: {
      ...proxyHeadersToRecord(server.proxyHeaders),
      ...getAuthHeaders(server),
      'X-Meal-Model-Version': '2',
    },
    ...(container
      ? {
          containerId: container.id,
          containerName: container.name,
          volumeLabel: drinkVolumeLabel(container),
        }
      : {}),
    weightUnit,
  };
}

let syncQueue: Promise<unknown> = Promise.resolve();

/**
 * Runs one sync or clear at a time, in the order asked. Without this, a sync
 * waiting on the stored login could finish after a clear and write the login
 * back after the server was removed.
 */
function enqueue(task: () => Promise<void>): Promise<void> {
  const result = syncQueue.then(task, task);
  syncQueue = result;
  return result;
}

async function store(config: BackgroundWaterConfig | null): Promise<void> {
  if (!BackgroundWaterModule) return;
  try {
    const stored = await BackgroundWaterModule.setConfig(
      config ? JSON.stringify(config) : null
    );
    if (stored === false) {
      addLog('[Background water] The device refused to store it', 'WARNING');
    }
  } catch (error) {
    addLog(`[Background water] Could not update: ${String(error)}`, 'WARNING');
  }
}

/**
 * Keeps the native copy of the login in step with the signed-in server, the
 * dashboard's container and the weight unit. With no signed-in server the copy
 * is erased, so nothing about the account stays readable outside the app.
 */
export function syncBackgroundWater(
  container: BackgroundWaterContainer | undefined,
  weightUnit: 'kg' | 'lbs' = 'kg'
): Promise<void> {
  return enqueue(async () => {
    if (!BackgroundWaterModule) return;
    try {
      await store(
        buildBackgroundWaterConfig(
          await getActiveServerConfig(),
          container,
          weightUnit
        )
      );
    } catch (error) {
      addLog(
        `[Background water] Could not update: ${String(error)}`,
        'WARNING'
      );
    }
  });
}

/** Erases the native copy, e.g. when the user signs out or removes the server. */
export function clearBackgroundWater(): Promise<void> {
  // The native medication reminder handler also forgets whose reminders it may log.
  return enqueue(() => {
    setNativeMedicationActiveUser(null);
    return store(null);
  });
}

/**
 * Tells the native medication reminder handler which account's reminders it may
 * log. Queued with the syncs and clears, so a sign-out's reset and a later
 * sign-in's id are applied in the order they were asked and never overwrite
 * each other.
 */
export function syncMedicationActiveUser(userId: string): Promise<void> {
  return enqueue(async () => {
    setNativeMedicationActiveUser(userId);
  });
}

export interface AndroidLauncherShortcutPayload {
  id: string;
  title: string;
  longLabel?: string;
  icon: string;
  nativeBackgroundWater?: boolean;
}

/**
 * Android: puts the "Log water" launcher shortcut back, labelled in the app
 * language. Kept as a fallback for builds without `setLauncherShortcuts`.
 */
export function refreshBackgroundWaterShortcut(
  shortLabel: string,
  longLabel: string
): Promise<void> {
  return enqueue(async () => {
    if (!BackgroundWaterModule?.refreshShortcut) return;
    try {
      BackgroundWaterModule.refreshShortcut(shortLabel, longLabel);
    } catch (error) {
      addLog(
        `[Background water] Could not restore the shortcut: ${String(error)}`,
        'WARNING'
      );
    }
  });
}

export type AndroidLauncherShortcutsResult =
  'published' | 'failed' | 'unsupported';

/**
 * Android: replaces the dynamic launcher shortcut list atomically in slot
 * order (handling the native background Log water shortcut alongside
 * screen-opening shortcuts). Returns `'unsupported'` on a build that predates
 * this native method so callers can fall back to `expo-quick-actions`,
 * `'published'` on success, and `'failed'` when Android refuses or throws.
 */
export function setAndroidLauncherShortcuts(
  items: readonly AndroidLauncherShortcutPayload[]
): Promise<AndroidLauncherShortcutsResult> {
  return new Promise<AndroidLauncherShortcutsResult>((resolve) => {
    void enqueue(async () => {
      if (!BackgroundWaterModule?.setLauncherShortcuts) {
        resolve('unsupported');
        return;
      }
      try {
        const ok = BackgroundWaterModule.setLauncherShortcuts(
          JSON.stringify(items)
        );
        if (!ok) {
          addLog(
            '[Background water] Android refused to update launcher shortcuts',
            'WARNING'
          );
          resolve('failed');
          return;
        }
        resolve('published');
      } catch (error) {
        addLog(
          `[Background water] Could not update launcher shortcuts: ${String(error)}`,
          'WARNING'
        );
        resolve('failed');
      }
    });
  });
}

/**
 * Android: returns the shortcut IDs currently pinned on the user's home
 * screen, or an empty array when unsupported or unreadable.
 */
export function getAndroidPinnedShortcutIds(): string[] {
  if (!BackgroundWaterModule?.getPinnedShortcutIds) return [];
  try {
    const raw = BackgroundWaterModule.getPinnedShortcutIds();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (id): id is string => typeof id === 'string' && id.length > 0
    );
  } catch {
    return [];
  }
}

/**
 * Android: refreshes labels and icons for existing pinned home-screen
 * shortcuts across the full shortcut catalog without altering dynamic launcher
 * menu slots.
 */
export function updateAndroidPinnedShortcuts(
  items: readonly AndroidLauncherShortcutPayload[]
): Promise<AndroidLauncherShortcutsResult> {
  return new Promise<AndroidLauncherShortcutsResult>((resolve) => {
    void enqueue(async () => {
      if (!BackgroundWaterModule?.updatePinnedShortcuts) {
        resolve('unsupported');
        return;
      }
      try {
        const ok = BackgroundWaterModule.updatePinnedShortcuts(
          JSON.stringify(items)
        );
        if (!ok) {
          addLog(
            '[Background water] Android refused to update pinned shortcuts',
            'WARNING'
          );
          resolve('failed');
          return;
        }
        resolve('published');
      } catch (error) {
        addLog(
          `[Background water] Could not update pinned shortcuts: ${String(error)}`,
          'WARNING'
        );
        resolve('failed');
      }
    });
  });
}

/**
 * Android: true when the active launcher supports pinning shortcuts directly
 * to the home screen.
 */
export function isAndroidPinShortcutSupported(): boolean {
  if (!BackgroundWaterModule?.isPinShortcutSupported) return false;
  try {
    return BackgroundWaterModule.isPinShortcutSupported();
  } catch {
    return false;
  }
}

/**
 * Android: asks the launcher to pin a single shortcut directly to the home
 * screen. Returns false if unsupported or refused (for example when pinning
 * background Log water while not signed in).
 */
export function pinAndroidLauncherShortcut(
  item: AndroidLauncherShortcutPayload
): boolean {
  if (!BackgroundWaterModule?.pinLauncherShortcut) return false;
  try {
    return BackgroundWaterModule.pinLauncherShortcut(JSON.stringify(item));
  } catch (error) {
    addLog(
      `[Background water] Could not pin shortcut: ${String(error)}`,
      'WARNING'
    );
    return false;
  }
}

export function onAppBecameActive(run: () => void): () => void {
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') run();
  });
  return () => subscription.remove();
}
