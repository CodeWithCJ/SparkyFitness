import { Platform } from 'react-native';
import WatchConnectivity from '../../modules/watch-connectivity';
import { getAuthHeaders } from './api/authService';
import {
  getActiveServerConfig,
  getActiveServerConfigId,
  getSavedActiveServerConfigId,
  proxyHeadersToRecord,
  type ServerConfig,
} from './storage';
import { normalizeUrl } from '../utils/serverUrl';

let credentialSyncQueue: Promise<void> = Promise.resolve();
let latestSyncTicket = 0;
// Whether the native call of the last sync that wrote failed (it rejected).
// A context push carries on regardless (the credential copy is best effort);
// recordSignedInWatchAccount does not.
let lastCredentialWriteFailed = false;

/**
 * Syncs the active server's owner id and credentials to the Android native
 * watch-connectivity module from a single `ServerConfig` snapshot so the
 * headless Wear OS listener service uses one consistent server configuration.
 * Calls are serialized and superseded snapshots are skipped before each native
 * write so overlapping context pushes cannot interleave owner and credentials.
 *
 * On iOS, `useWatchWorkoutBridge` already owns `setTelemetryOwner` and the
 * native module has no headless credential store, so this only reads the active
 * server id.
 */
export async function syncWatchServerCredentials(): Promise<string | null> {
  if (Platform.OS !== 'android') {
    return getActiveServerConfigId();
  }
  const ticket = ++latestSyncTicket;
  const activeCfg = await getActiveServerConfig();
  const workoutServerId = activeCfg?.id ?? null;
  const watch = WatchConnectivity;
  if (!watch) {
    return workoutServerId;
  }
  const run = async (): Promise<string | null> => {
    if (ticket !== latestSyncTicket) {
      return workoutServerId;
    }
    const isSnapshotCurrent = async (): Promise<boolean> => {
      if (ticket !== latestSyncTicket) return false;
      const latestCfg = await getActiveServerConfig();
      return (
        (latestCfg?.id ?? null) === workoutServerId &&
        (latestCfg?.url ?? null) === (activeCfg?.url ?? null)
      );
    };
    try {
      if (!(await isSnapshotCurrent())) {
        return workoutServerId;
      }
      await watch.setTelemetryOwner?.(workoutServerId ?? '');
      if (!(await isSnapshotCurrent())) {
        return workoutServerId;
      }
      if (activeCfg?.url) {
        await watch.setServerCredentials?.(
          normalizeUrl(activeCfg.url),
          {
            ...proxyHeadersToRecord(activeCfg.proxyHeaders),
            ...getAuthHeaders(activeCfg),
            'X-Meal-Model-Version': '2',
          },
          workoutServerId ?? ''
        );
      } else {
        await watch.clearServerCredentials?.();
      }
      lastCredentialWriteFailed = false;
    } catch {
      // Best-effort credential cache for Android headless Wear OS service.
      lastCredentialWriteFailed = true;
    }
    return workoutServerId;
  };
  const resultPromise = credentialSyncQueue.then(run, run);
  credentialSyncQueue = resultPromise.then(
    () => undefined,
    () => undefined
  );
  return resultPromise;
}

/**
 * For a reader that judges native data against the signed-in account (the
 * Garmin snapshot cache): records the active server's owner and credentials
 * natively, as a context push does, but only while one is signed in and
 * readable, and never clears anything; then waits until every credential sync
 * queued before it has run, so a superseded call does not leave the native
 * side on the previous account. Answers the owner, or null when no active
 * server is saved (signed out: the identity change already cleared things).
 * Rejects when one is saved but cannot be read (a keychain failure), so that
 * is never taken for signed out, and when the native call that records it
 * failed, so a reader does not judge its data against an account that was
 * not recorded.
 */
export async function recordSignedInWatchAccount(): Promise<string | null> {
  const savedId = await getSavedActiveServerConfigId();
  if (savedId === null) return null;
  const activeCfg = await getActiveServerConfig();
  if (activeCfg?.id !== savedId) {
    throw new Error('The active server configuration could not be read');
  }
  await syncWatchServerCredentials();
  await credentialSyncQueue;
  if (lastCredentialWriteFailed) {
    throw new Error('The watch account could not be recorded natively');
  }
  return savedId;
}

/**
 * Verifies that an inbound watch payload belongs to the currently active server
 * configuration when the payload carries an `ownerId`. Payloads without an
 * `ownerId` (iOS Apple Watch transfers) pass through unchanged.
 */
export async function isPayloadForActiveServer(payload: {
  ownerId?: string;
}): Promise<boolean> {
  if (!payload.ownerId) {
    return true;
  }
  const activeOwnerId = await getActiveServerConfigId();
  return Boolean(activeOwnerId) && payload.ownerId === activeOwnerId;
}

/**
 * Resolves and validates the active `ServerConfig` for a watch payload's
 * `ownerId` (or the active server when `ownerId` is omitted on iOS). Returns
 * `null` when no server config exists or when an explicit `ownerId` does not
 * match the currently active server config.
 */
export async function resolveWatchServerConfig(
  ownerId?: string
): Promise<ServerConfig | null> {
  const cleanOwner = ownerId?.trim() ?? '';
  const active = await getActiveServerConfig();
  if (!active) return null;
  if (cleanOwner !== '' && active.id !== cleanOwner) return null;
  return active;
}
