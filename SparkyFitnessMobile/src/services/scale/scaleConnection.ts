import { addLog } from '../LogService';
import { connectScale, ensureBluetoothAccess } from './bleTransport';
import { getDriverById } from './scaleRegistry';
import type {
  PairedScale,
  ScaleEvent,
  ScaleNutritionProfile,
  ScaleOfflineRecord,
  ScalePreset,
} from './ScaleDriver';

/** How long a new attempt waits for the previous one at the same scale to finish and close. */
const PREVIOUS_ATTEMPT_WAIT_MS = 5000;

/** Per device id: resolves once the latest attempt has failed or its link has been closed. */
const attempts = new Map<string, Promise<void>>();

async function waitForPrevious(
  previous: Promise<void> | undefined
): Promise<boolean> {
  if (!previous) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), PREVIOUS_ATTEMPT_WAIT_MS);
  });
  const settled = previous.then(
    () => true,
    () => true
  );
  const completed = await Promise.race([settled, timeout]);
  clearTimeout(timer);
  return completed;
}

export type ConnectOutcome =
  | {
      readonly kind: 'connected';
      readonly setNutritionProfile?: (
        profile: ScaleNutritionProfile | null
      ) => Promise<void>;
      readonly queryPresets?: () => Promise<ScalePreset[]>;
      readonly setPresets?: (
        presets: readonly ScalePreset[]
      ) => Promise<ScalePreset[]>;
      readonly queryOfflineHistory?: (
        sinceEpoch?: number
      ) => Promise<ScaleOfflineRecord[]>;
      close(): Promise<void>;
    }
  | {
      readonly kind: 'failed';
      readonly reason: 'bluetooth-off' | 'permission-denied' | 'not-found';
    };

async function openConnection(
  paired: PairedScale,
  onEvent: (event: ScaleEvent) => void
): Promise<ConnectOutcome> {
  const driver = getDriverById(paired.driverId);
  if (!driver) {
    void addLog(`[scale] no driver for ${paired.driverId}`, 'WARNING');
    return { kind: 'failed', reason: 'not-found' };
  }
  const access = await ensureBluetoothAccess();
  if (access !== 'ready') return { kind: 'failed', reason: access };

  const result = await connectScale(paired.deviceId);
  if (result.kind === 'failed') {
    void addLog(`[scale] connect failed: ${result.message}`, 'INFO');
    return { kind: 'failed', reason: 'not-found' };
  }

  const session = driver.openSession(result.connection.transport, paired);
  try {
    await session.start(onEvent);
  } catch (error) {
    await session.stop().catch(() => undefined);
    await result.connection.disconnect().catch(() => undefined);
    void addLog(
      `[scale] session start failed: ${error instanceof Error ? error.message : String(error)}`,
      'WARNING'
    );
    return { kind: 'failed', reason: 'not-found' };
  }
  const setNutritionProfile = session.setNutritionProfile
    ? (profile: ScaleNutritionProfile | null) =>
        session.setNutritionProfile!(profile)
    : undefined;
  const queryPresets = session.queryPresets
    ? () => session.queryPresets!()
    : undefined;
  const setPresets = session.setPresets
    ? (presets: readonly ScalePreset[]) => session.setPresets!(presets)
    : undefined;
  const queryOfflineHistory = session.queryOfflineHistory
    ? (sinceEpoch?: number) => session.queryOfflineHistory!(sinceEpoch)
    : undefined;
  return {
    kind: 'connected',
    setNutritionProfile,
    queryPresets,
    setPresets,
    queryOfflineHistory,
    close: async () => {
      await session.stop();
      await result.connection.disconnect();
    },
  };
}

/**
 * Checks access, connects by the stored device id, opens the driver's session and
 * returns a closer. Expected failures come back as values, never as exceptions.
 *
 * Attempts at the same scale are serialized: leaving and re-opening a food entry
 * quickly must not let the old attempt's cleanup cancel the new attempt's link
 * (cancelling is per device id), so a new attempt first waits for the previous one
 * to fail or be closed.
 */
export async function connectPairedScale(
  paired: PairedScale,
  onEvent: (event: ScaleEvent) => void
): Promise<ConnectOutcome> {
  const previous = attempts.get(paired.deviceId);
  let settled = false;
  let release: () => void = () => undefined;
  const mine = new Promise<void>((resolve) => {
    release = resolve;
  });
  const releaseMine = (): void => {
    if (settled) return;
    settled = true;
    release();
  };
  attempts.set(paired.deviceId, mine);
  void mine.then(() => {
    if (attempts.get(paired.deviceId) === mine)
      attempts.delete(paired.deviceId);
  });

  const previousSettled = await waitForPrevious(previous);
  if (!previousSettled) {
    void addLog(
      `[scale] previous connection attempt for ${paired.deviceId} did not finish in time`,
      'WARNING'
    );
    if (previous) {
      void previous.finally(releaseMine);
    } else {
      releaseMine();
    }
    return { kind: 'failed', reason: 'not-found' };
  }
  let startupCompleted = false;
  let disconnectedDuringStartup = false;
  const wrappedOnEvent = (event: ScaleEvent): void => {
    if (event.kind === 'disconnected') {
      if (startupCompleted) {
        releaseMine();
      } else {
        disconnectedDuringStartup = true;
      }
    }
    onEvent(event);
  };
  let outcome: ConnectOutcome;
  try {
    outcome = await openConnection(paired, wrappedOnEvent);
  } catch (error) {
    releaseMine();
    throw error;
  }
  if (outcome.kind === 'failed') {
    releaseMine();
    return outcome;
  }
  if (disconnectedDuringStartup) {
    try {
      await outcome.close();
    } catch {
      // best-effort cleanup of the disconnected session/link
    } finally {
      releaseMine();
    }
    return { kind: 'failed', reason: 'not-found' };
  }
  startupCompleted = true;
  return {
    kind: 'connected',
    setNutritionProfile: outcome.setNutritionProfile,
    queryPresets: outcome.queryPresets,
    setPresets: outcome.setPresets,
    queryOfflineHistory: outcome.queryOfflineHistory,
    close: async () => {
      try {
        await outcome.close();
      } finally {
        releaseMine();
      }
    },
  };
}
