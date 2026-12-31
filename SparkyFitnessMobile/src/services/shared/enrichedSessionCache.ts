import AsyncStorage from '@react-native-async-storage/async-storage';
import type { WorkoutTelemetry } from '../../types/healthRecords';

/**
 * Remembers which workout sessions already had their telemetry collected.
 *
 * Telemetry collection (GPS route plus the heart-rate / speed / power / cadence
 * series) costs on the order of a dozen native reads per session, and the
 * foreground sync window is the user's whole configured range rather than an
 * incremental cursor — so without this every sync re-reads and re-uploads the
 * same sessions forever (#2191).
 *
 * It is also what lets the per-run budget stay small without stranding data:
 * the budget claim skips sessions already recorded here, so successive syncs
 * work through the backlog instead of re-picking the same newest few.
 *
 * Lives in `shared/` because both platform providers use it; the key builder
 * takes the identity and change marker each platform can supply.
 */

// v2 was scoped to a saved connection. Another login can reuse that
// connection, so there is no safe profile to inherit its upload receipts.
// The normal per-run budget bounds re-collection after an upgrade.
const STORAGE_KEY_PREFIX = '@SparkyFitness/enrichedSessions.v3';
const LEGACY_STORAGE_KEY_PREFIXES = [
  '@SparkyFitness/enrichedSessions',
  '@SparkyFitness/enrichedSessions.v2',
];

/**
 * Entries kept before the oldest are evicted. Each key is short (an id plus a
 * timestamp), so this stays well under 100 KB while covering far more sessions
 * than any realistic sync window.
 */
export const MAX_ENRICHED_SESSION_KEYS = 500;

/**
 * Grace period (in milliseconds) before a session with no heart rate telemetry is
 * permanently cached.
 *
 * It is common for a session and its heart rate to come from different apps or
 * sync at different times (e.g. Google Fit creates a walking/running activity with
 * speed or cadence first, and Gadgetbridge or a wearable syncs heart rate minutes
 * or hours later).
 *
 * Caching an incomplete telemetry result immediately would permanently lock out
 * late-arriving heart rate samples (#2300). Within this 24-hour window, sessions
 * without heart rate remain uncached so subsequent syncs retry collection. After
 * the grace period expires, sessions without heart rate are cached permanently to
 * avoid infinite re-queries on phone-only or manual workouts.
 *
 * Note on sync windows: the cache being open is necessary but not sufficient —
 * something still has to re-read the session. Background sync reads from
 * (cursor - 6h), so HR landing within that overlap is picked up headlessly;
 * HR arriving later is only re-read by a foreground sync whose configured
 * range still covers that day. The window is deliberately wider than the 6h
 * overlap so a manual sync can recover what background sync has moved past.
 */
export const SESSION_TELEMETRY_GRACE_PERIOD_MS = 24 * 60 * 60 * 1000;

/**
 * Structural view of a platform telemetry bundle.
 *
 * Declared here rather than imported so `shared/` keeps no dependency on either
 * provider; both `SessionTelemetryBundle` types assign to it structurally.
 */
export interface SessionTelemetryBundleLike {
  gps_points?: readonly unknown[];
  hr_samples?: readonly unknown[];
  laps?: readonly unknown[];
  telemetry?: WorkoutTelemetry;
  incomplete?: boolean;
}

/**
 * Checks if a session bundle contains heart rate telemetry.
 *
 * Heart rate is the primary metric written asynchronously by wearables
 * (smart rings, fitness bands, smartwatches) into Health Connect / HealthKit.
 */
export const hasHeartRateTelemetry = (
  bundle: SessionTelemetryBundleLike | null | undefined
): boolean => {
  if (!bundle) return false;
  if (Array.isArray(bundle.hr_samples) && bundle.hr_samples.length > 0) {
    return true;
  }
  return typeof bundle.telemetry?.avg_heart_rate === 'number';
};

/**
 * Whether a session is young enough that its heart rate could still arrive.
 *
 * Also what tells a grace-window re-read apart from genuine backlog in the
 * budget claim: a session this recent is either being collected for the first
 * time or retried for its heart rate, and either way it is work this run may
 * repeat next run. Anything older is a one-shot read that must not be crowded
 * out by it — see `createGraceWindowClaimLimiter` in telemetryBudget.ts.
 *
 * An unreadable or missing end time is reported as outside the window, so the
 * fallback everywhere is the old behaviour: cache once, read once.
 */
export const isWithinTelemetryGracePeriod = (
  sessionEndTime?: string | Date | null,
  nowMs: number = Date.now()
): boolean => {
  if (!sessionEndTime) return false;
  const endMs =
    typeof sessionEndTime === 'string'
      ? Date.parse(sessionEndTime)
      : sessionEndTime instanceof Date
        ? sessionEndTime.getTime()
        : NaN;
  if (!Number.isFinite(endMs)) return false;

  return nowMs - endMs < SESSION_TELEMETRY_GRACE_PERIOD_MS;
};

/**
 * Determines whether a session should be recorded in the enriched session cache.
 *
 * A session is cached immediately if it already carries heart rate telemetry.
 * If heart rate telemetry is missing, the session remains uncached during the
 * 24-hour grace window so subsequent syncs can pick up late-arriving samples
 * from wearables.
 *
 * @param bundle The collected telemetry bundle
 * @param sessionEndTime Optional end timestamp of the session
 * @param nowMs Current time in milliseconds (defaults to Date.now(), injected for tests)
 */
export const shouldCacheEnrichedSession = (
  bundle: SessionTelemetryBundleLike | null | undefined,
  sessionEndTime?: string | Date | null,
  nowMs: number = Date.now()
): boolean => {
  if (hasHeartRateTelemetry(bundle)) return true;
  return !isWithinTelemetryGracePeriod(sessionEndTime, nowMs);
};

/**
 * Identity plus a change marker, so a session that is still being written to
 * (a workout that has not finished syncing from the watch, a record edited
 * afterwards) is re-collected rather than frozen at its first reading.
 *
 * Returns null when there is no stable identity to key on — such a session is
 * never cached and is treated as always-uncollected.
 */
export const sessionTelemetryKey = (
  id: string | undefined | null,
  changeMarker: string | undefined | null
): string | null => {
  if (!id) return null;
  return `${id}:${changeMarker ?? ''}`;
};

// The sync run supplies the verified import destination (server address
// and profile). Never look up the active login again during a queued write.
const storageKeyForScope = (scope: string) => `${STORAGE_KEY_PREFIX}:${scope}`;

// Keep only the most recent scope in memory. Each caller holds its own
// snapshot even if another profile starts loading before its read finishes.
type Snapshot = { keys: string[]; index: Set<string> };
let cached: { scope: string; snapshot: Promise<Snapshot> } | undefined;
let legacyKeyCleared = false;

/**
 * Removes every key written under a prefix this cache no longer reads, matching
 * both the bare prefix and its per-server `:scope` suffixes. Never throws: the
 * caller is a cache load, and losing a sweep only leaves dead bytes behind.
 */
const sweepLegacyKeys = async (): Promise<void> => {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const stale = keys.filter((key) =>
      LEGACY_STORAGE_KEY_PREFIXES.some(
        (prefix) => key === prefix || key.startsWith(`${prefix}:`)
      )
    );
    if (stale.length > 0) await AsyncStorage.multiRemove(stale);
  } catch {
    // Best effort.
  }
};

const readScope = async (scope: string): Promise<string[]> => {
  try {
    const raw = await AsyncStorage.getItem(storageKeyForScope(scope));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((k): k is string => typeof k === 'string')
      : [];
  } catch {
    // A corrupt or unreadable store only costs us a round of re-collection.
    return [];
  }
};

const load = (scope: string): Promise<Snapshot> => {
  if (cached?.scope === scope) return cached.snapshot;
  const snapshot = readScope(scope).then(async (keys) => {
    if (!legacyKeyCleared) {
      legacyKeyCleared = true;
      await sweepLegacyKeys();
    }
    return { keys, index: new Set(keys) };
  });
  cached = { scope, snapshot };
  return snapshot;
};

/** Whether this destination already received the session's telemetry. */
export const hasEnrichedSession = async (
  scope: string | undefined,
  key: string | null
): Promise<boolean> => {
  if (!scope || !key) return false;
  return (await load(scope)).index.has(key);
};

/**
 * Collection recency for every cached session, as key -> position.
 *
 * `commit` re-appends a key it already holds, so a session's position is how
 * recently its telemetry was collected: position 0 is the least recently
 * collected. A forced run orders its candidates by this so repeated runs walk
 * through the backlog instead of re-reading the same newest few every time —
 * the budget bounds one run, this is what makes successive runs progress.
 */
export const enrichedSessionOrder = async (
  scope: string | undefined
): Promise<ReadonlyMap<string, number>> => {
  const list = scope ? (await load(scope)).keys : [];
  const order = new Map<string, number>();
  list.forEach((key, index) => order.set(key, index));
  return order;
};

/**
 * Whether this profile on this server holds any collected-telemetry records at all.
 *
 * Used to decide whether offering "re-send workout details" is meaningful: with
 * an empty cache nothing is being skipped, so a forced run and a normal one do
 * exactly the same work and the choice is noise.
 */
export const hasAnyEnrichedSessions = async (
  scope: string | undefined
): Promise<boolean> => {
  return scope ? (await load(scope)).keys.length > 0 : false;
};

// Commits are serialised. Without this, two runs (a foreground sync overlapping
// a background one — telemetryBudget.ts notes they are not mutually exclusive)
// both await load(), capture the same array, and the second computes its merge
// from a stale base, discarding the first run's keys.
let writeChain: Promise<void> = Promise.resolve();

const commit = async (scope: string, fresh: string[]): Promise<void> => {
  const existing = (await load(scope)).keys;
  // Re-adding an existing key moves it to the newest end, so sessions that keep
  // appearing in the sync window are not evicted by a one-off backfill burst.
  const merged = [...existing.filter((k) => !fresh.includes(k)), ...fresh];
  const trimmed = merged.slice(-MAX_ENRICHED_SESSION_KEYS);
  cached = {
    scope,
    snapshot: Promise.resolve({ keys: trimmed, index: new Set(trimmed) }),
  };

  try {
    await AsyncStorage.setItem(
      storageKeyForScope(scope),
      JSON.stringify(trimmed)
    );
  } catch {
    // In-memory state still holds for the rest of this process; the worst case
    // is re-collecting after a restart. Never fail a sync over the cache.
  }
};

/**
 * Records sessions as collected, oldest-evicted-first. Batched per sync run so
 * a run costs one write rather than one per session.
 *
 * INVARIANT — an entry here means "the server durably holds this session's
 * telemetry", not "we read it". Anything weaker loses data, because a cached
 * session is never re-collected: the next sync re-sends it as a summary-only
 * record. So commit only after an upload the server accepted in full, and only
 * for sessions whose records actually entered that upload — see
 * `sessionTelemetryOutcomesUsable` in healthSyncEngine.ts, which withholds the
 * drain when the session read itself timed out or rejected. A run that threw,
 * or that came back with per-record rejections, must leave its staging
 * undrained — per-record rejections do not hold the sync cursor, and a
 * foreground window is the user's configured range rather than the cursor, so
 * the rejected workout WILL be re-sent, and it must carry its telemetry when
 * it is. Rejections are real: see PR #2136, where the server rejected
 * fractional telemetry values outright.
 */
export const markEnrichedSessions = async (
  scope: string | undefined,
  keys: (string | null)[]
): Promise<void> => {
  const fresh = keys.filter((k): k is string => Boolean(k));
  if (!scope || fresh.length === 0) return;

  const run = writeChain.then(() => commit(scope, fresh));
  // The chain must survive a rejected commit, or every later write is skipped.
  writeChain = run.catch(() => undefined);
  return run;
};

/**
 * Reset seam for tests.
 *
 * No Settings action calls this: there is no in-app way to clear the cache, so
 * a session wrongly recorded here stays uncollected until its key changes or
 * the storage prefix is bumped (see STORAGE_KEY_PREFIX). Wiring it to a
 * "re-collect telemetry" control is the obvious use, and the reason to keep it
 * exported rather than fold it into the test helper below.
 */
export const clearEnrichedSessions = async (scope: string): Promise<void> => {
  if (cached?.scope === scope) cached = undefined;
  try {
    await AsyncStorage.removeItem(storageKeyForScope(scope));
  } catch {
    // Best effort.
  }
};

/** Drops the in-memory copy so the next read comes from storage (tests). */
export const _resetEnrichedSessionCacheForTests = (): void => {
  cached = undefined;
  legacyKeyCleared = false;
  writeChain = Promise.resolve();
};
