import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AESEncryptionKey,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync,
} from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import type { HeartRateSource } from '@workspace/shared';
import { addLog } from '../services/LogService';
import { deleteWatchRunsForConfig } from '../services/watchRunQueue';
import WatchConnectivity, {
  type WatchHeartRateSamplePayload,
} from '../../modules/watch-connectivity';

const STORAGE_KEY = 'sparky.watchTelemetryBuffer';
export const WATCH_DETACHED_WORKOUT_OPS_KEY_PREFIX =
  'sparky.watchDetachedWorkoutOps.';
export const WATCH_DETACHED_REV_CHAIN_KEY_PREFIX =
  'sparky.watchDetachedRevChain.';
export const MAX_RELEASED_CHUNK_GROUPS_PER_SESSION = 64;
const WATCH_DETACHED_STOP_CONFLICTS_KEY_PREFIX =
  'sparky.watchDetachedStopConflicts.';

export function watchDetachedWorkoutOpsKey(ownerId: string): string {
  return `${WATCH_DETACHED_WORKOUT_OPS_KEY_PREFIX}${ownerId}`;
}

export function watchDetachedRevChainKey(ownerId: string): string {
  return `${WATCH_DETACHED_REV_CHAIN_KEY_PREFIX}${ownerId}`;
}

export function watchDetachedStopConflictsKey(ownerId: string): string {
  return `${WATCH_DETACHED_STOP_CONFLICTS_KEY_PREFIX}${ownerId}`;
}

// Per-config detached storage write fence: deleting a server config bumps its
// generation and drains its pending detached writes (workout ops, revision
// chain, and stop conflicts) before removing the keys, without delaying or
// invalidating writes for other configs.
const detachedStorageGenerationByConfig = new Map<string, number>();
const detachedStorageWriteChainByConfig = new Map<string, Promise<void>>();

export type WatchDetachedStorageKind = 'ops' | 'revChain' | 'stopConflicts';

function detachedStorageKey(
  kind: WatchDetachedStorageKind,
  ownerId: string
): string {
  switch (kind) {
    case 'ops':
      return watchDetachedWorkoutOpsKey(ownerId);
    case 'revChain':
      return watchDetachedRevChainKey(ownerId);
    case 'stopConflicts':
      return watchDetachedStopConflictsKey(ownerId);
  }
}

export function getWatchDetachedStorageGeneration(ownerId: string): number {
  return detachedStorageGenerationByConfig.get(ownerId) ?? 0;
}

export function writeWatchDetachedStorage(
  kind: WatchDetachedStorageKind,
  ownerId: string,
  expectedGeneration: number,
  serialized: string | null
): Promise<boolean> {
  if (!ownerId) return Promise.resolve(false);
  const prev =
    detachedStorageWriteChainByConfig.get(ownerId) ?? Promise.resolve();
  const run = prev
    .catch(() => undefined)
    .then(async (): Promise<boolean> => {
      if (
        (detachedStorageGenerationByConfig.get(ownerId) ?? 0) !==
        expectedGeneration
      ) {
        return false;
      }
      const key = detachedStorageKey(kind, ownerId);
      try {
        if (serialized == null) {
          await AsyncStorage.removeItem(key);
        } else {
          await AsyncStorage.setItem(key, serialized);
        }
        return (
          (detachedStorageGenerationByConfig.get(ownerId) ?? 0) ===
          expectedGeneration
        );
      } catch {
        return false;
      }
    });
  const settled = run.then(
    () => undefined,
    () => undefined
  );
  detachedStorageWriteChainByConfig.set(ownerId, settled);
  void settled.finally(() => {
    if (detachedStorageWriteChainByConfig.get(ownerId) === settled) {
      detachedStorageWriteChainByConfig.delete(ownerId);
    }
  });
  return run;
}
const KEY_STORE = 'sparky.watchTelemetryKey';
const keyStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/**
 * One buffer per server config. There is no shared buffer: telemetry with no
 * owner has nowhere it can be posted, so it is neither read nor written.
 */
function bufferKey(ownerId: string): string {
  return `${STORAGE_KEY}.${ownerId}`;
}

let onAccountSwitch: (() => void) | null = null;

/** The hook drops its in-memory sessions when the signed-in account changes. */
export function setWatchTelemetryAccountSwitchHandler(
  handler: () => void
): () => void {
  onAccountSwitch = handler;
  return () => {
    if (onAccountSwitch === handler) onAccountSwitch = null;
  };
}

/** Reads the configs an identity change must purge. Safe to call again. */
type WatchTelemetryPurgeIdReader = () => Promise<Iterable<string>>;

// Work left over from identity changes. Module state, so it runs whether or
// not the bridge is mounted. A reader leaves the list only once it has read
// its ids, and a config leaves the set only once its purge succeeded.
const pendingIdReaders: WatchTelemetryPurgeIdReader[] = [];
const pendingPurges = new Set<string>();
let settleRun: Promise<boolean> | null = null;

function logPurgeFailure(what: string, error: unknown): void {
  addLog(
    `Watch telemetry ${what} on account switch failed: ${
      error instanceof Error ? error.message : String(error)
    }`,
    'WARNING'
  );
}

/**
 * Resolves true once every identity change so far has had its configs read
 * and purged. False means a read or a purge failed; it stays pending, and
 * restore must stop and call this again later. Work added while this runs
 * is finished before it resolves true.
 */
export function settleWatchTelemetryPurges(): Promise<boolean> {
  if (settleRun) return settleRun;
  const run = (async (): Promise<boolean> => {
    for (;;) {
      while (pendingIdReaders.length > 0) {
        const read = pendingIdReaders[0];
        try {
          for (const id of await read()) {
            if (id) pendingPurges.add(id);
          }
        } catch (error) {
          logPurgeFailure('config read', error);
          return false;
        }
        pendingIdReaders.splice(pendingIdReaders.indexOf(read), 1);
      }
      if (pendingPurges.size === 0) return true;
      for (const ownerId of [...pendingPurges]) {
        try {
          await deleteWatchTelemetryForConfig(ownerId);
          pendingPurges.delete(ownerId);
        } catch (error) {
          logPurgeFailure('purge', error);
          return false;
        }
      }
    }
  })();
  settleRun = run;
  void run.finally(() => {
    if (settleRun === run) settleRun = null;
  });
  return run;
}

/**
 * Telemetry is keyed by server config, not by person, and the next account
 * may use the same config. Queues a purge of the configs `readConfigIds`
 * names: their saved buffers and queued batches, so nothing is restored or
 * posted under the new account's credentials. The bridge drops what it
 * holds now; restore waits until the read and every purge have succeeded.
 */
export function notifyWatchTelemetryAccountSwitch(
  readConfigIds: WatchTelemetryPurgeIdReader
): void {
  pendingIdReaders.push(readConfigIds);
  void settleWatchTelemetryPurges();
  onAccountSwitch?.();
}

export interface WatchTelemetryAttribution {
  steps: { setId: string; exerciseEntryId: string }[];
  completedAtBySetId: Record<string, number>;
  startedAt: number | null;
  activeSetId: string | null;
}

/**
 * Heart rate and energy the watch reported for ONE live-workout session,
 * keyed by exercise_entries id.
 *
 * The samples are NOT cleared by a flush: every field the server derives
 * from a post (avg, max, calories, the zone rows it replaces) is computed
 * from the whole payload, so re-posting the accumulated series overwrites the
 * earlier, shorter one with a strictly better answer. Posting only the part
 * that arrived since would instead clobber an exercise's avg HR with its last
 * minute's.
 */
export interface WatchTelemetryPendingChunkGroup {
  exerciseEntryId: string;
  count: number;
  received: number[];
  /** Epoch ms when the first chunk of this group arrived, for bounded orphan release. */
  firstSeenAt?: number;
}

export interface WatchTelemetrySessionState {
  samples: Map<string, WatchHeartRateSamplePayload[]>;
  // Summed from the per-batch deltas the watch sends. Separate from the
  // samples because a batch can carry energy with no samples, or samples with
  // no energy — HealthKit permissions are granted per type.
  energy: Map<string, number>;
  // Largest duration the watch has reported for the exercise, in minutes.
  // The watch sends the cumulative window when the exercise is left.
  // Once the phone's completion timeline has disagreed with that, durations
  // come only from the timeline — a later batch must not put the watch's
  // larger number back.
  durations: Map<string, number>;
  durationFromTimeline: boolean;
  // `transferUserInfo` can redeliver, and energy is a delta, so applying a
  // batch twice would double calories.
  handledBatchClientIds: Set<string>;
  // Captured when the session goes live so a flush after the store is
  // cleared can still invalidate the diary for the right day.
  entryDate: string | null;
  // Holds something the server has not accepted yet.
  unposted: boolean;
  // When the phone stopped considering this session live; null while live.
  // Pruning treats null as still live, so a restored session that is not the
  // current workout has to set this or it stays in storage forever.
  endedAt: number | null;
  // Steps, completions and the active set, copied when the phone ends the
  // session. The watch's last batch arrives after the live store is cleared,
  // and that is the ordinary path for a workout finished on the phone.
  attribution: WatchTelemetryAttribution | null;
  /**
   * Apple's zone group for the whole session, kept so a later flush of the
   * series does not replace those seconds with a server recalculation.
   */
  appleZones?:
    | {
        index?: number;
        minimumBpm?: number | null;
        maximumBpm?: number | null;
        seconds: number;
      }[]
    | null;
  /** Exercise the zone group is posted on. The server clears the others. */
  appleZoneEntryId?: string | null;
  /**
   * What measured the heart rate of each exercise entry: the watch, or
   * headphones read through the phone. Null when both added readings to the
   * same entry, so no single source describes it.
   */
  hrSources: Map<string, HeartRateSource | null>;
  /**
   * Exercise entry ids verified via the server (`getWorkout`) for a workout
   * started directly on the watch without a live phone session.
   */
  verifiedEntryIds?: Set<string>;
  /**
   * Incomplete chunked detached telemetry groups keyed by `${exerciseEntryId}:${chunkGroupId}`.
   * While any group for an exercise is incomplete, attachment waits for the
   * remaining chunks so an out-of-order tail chunk cannot advance the server's
   * observed timestamp past earlier samples.
   */
  pendingChunkGroups?: Record<string, WatchTelemetryPendingChunkGroup>;
  /**
   * Bounded list of `${exerciseEntryId}:${chunkGroupId}` chunk groups whose
   * incomplete-chunk wait deadline already expired, persisted across phone
   * restarts so late sibling chunks upload immediately instead of waiting
   * another 120 seconds.
   */
  releasedChunkGroups?: string[];
  /**
   * Timestamp (`activeWorkoutStore.watchArmedAt`) when this session was last
   * armed on the watch, so a stale queued `workoutDiscard` from an earlier arm
   * cannot wipe the newer arm's finished buffer.
   */
  armedAt?: number | null;
  /**
   * Owning server config id recorded for detached watch-started telemetry so
   * uploads stay pinned to that exact server config even during an account switch.
   */
  ownerId?: string | null;
}

interface PersistedSession {
  samples: [string, WatchHeartRateSamplePayload[]][];
  energy: [string, number][];
  durations: [string, number][];
  durationFromTimeline: boolean;
  handledBatchClientIds: string[];
  entryDate: string | null;
  unposted: boolean;
  endedAt: number | null;
  attribution: WatchTelemetryAttribution | null;
  appleZones?: WatchTelemetrySessionState['appleZones'];
  appleZoneEntryId?: string | null;
  hrSources?: [string, HeartRateSource | null][];
  verifiedEntryIds?: string[];
  pendingChunkGroups?: Record<string, WatchTelemetryPendingChunkGroup>;
  releasedChunkGroups?: string[];
  armedAt?: number | null;
  ownerId?: string | null;
}

function normalizeReleasedChunkGroups(
  groups: readonly string[] | undefined
): string[] | undefined {
  if (!groups || groups.length === 0) return undefined;
  const deduped = new Set<string>();
  for (const key of groups) {
    if (typeof key === 'string' && key.length > 0) {
      deduped.delete(key);
      deduped.add(key);
    }
  }
  if (deduped.size === 0) return undefined;
  const arr = [...deduped];
  return arr.length > MAX_RELEASED_CHUNK_GROUPS_PER_SESSION
    ? arr.slice(-MAX_RELEASED_CHUNK_GROUPS_PER_SESSION)
    : arr;
}

function toPersisted(
  session: WatchTelemetrySessionState,
  forceUnposted = false
): PersistedSession {
  const hasPendingChunks =
    session.pendingChunkGroups != null &&
    Object.keys(session.pendingChunkGroups).length > 0;
  const releasedChunkGroups = normalizeReleasedChunkGroups(
    session.releasedChunkGroups
  );
  return {
    samples: [...session.samples.entries()],
    energy: [...session.energy.entries()],
    durations: [...session.durations.entries()],
    durationFromTimeline: session.durationFromTimeline,
    handledBatchClientIds: [...session.handledBatchClientIds],
    entryDate: session.entryDate,
    unposted: session.unposted || forceUnposted,
    endedAt: session.endedAt,
    attribution: session.attribution,
    appleZones: session.appleZones ?? null,
    appleZoneEntryId: session.appleZoneEntryId ?? null,
    hrSources: [...session.hrSources.entries()],
    ...(session.verifiedEntryIds && session.verifiedEntryIds.size > 0
      ? { verifiedEntryIds: [...session.verifiedEntryIds] }
      : {}),
    ...(hasPendingChunks
      ? { pendingChunkGroups: session.pendingChunkGroups }
      : {}),
    ...(releasedChunkGroups ? { releasedChunkGroups } : {}),
    ...(session.armedAt != null ? { armedAt: session.armedAt } : {}),
    ...(session.ownerId ? { ownerId: session.ownerId } : {}),
  };
}

function isSample(value: unknown): value is WatchHeartRateSamplePayload {
  if (value == null || typeof value !== 'object') return false;
  const sample = value as WatchHeartRateSamplePayload;
  return typeof sample.t === 'string' && typeof sample.bpm === 'number';
}

function isPairList(
  value: unknown,
  valueOk: (item: unknown) => boolean
): boolean {
  if (value == null) return true;
  if (!Array.isArray(value)) return false;
  return value.every(
    (entry) =>
      Array.isArray(entry) &&
      entry.length === 2 &&
      typeof entry[0] === 'string' &&
      valueOk(entry[1])
  );
}

function isPersistedSession(value: unknown): value is PersistedSession {
  if (value == null || typeof value !== 'object') return false;
  const session = value as PersistedSession;
  if (
    !isPairList(
      session.samples,
      (samples) => Array.isArray(samples) && samples.every(isSample)
    )
  ) {
    return false;
  }
  if (!isPairList(session.energy, (kcal) => typeof kcal === 'number')) {
    return false;
  }
  if (
    !isPairList(session.durations, (minutes) => typeof minutes === 'number')
  ) {
    return false;
  }
  if (
    session.handledBatchClientIds != null &&
    (!Array.isArray(session.handledBatchClientIds) ||
      session.handledBatchClientIds.some((id) => typeof id !== 'string'))
  ) {
    return false;
  }
  if (
    session.verifiedEntryIds != null &&
    (!Array.isArray(session.verifiedEntryIds) ||
      session.verifiedEntryIds.some((id) => typeof id !== 'string'))
  ) {
    return false;
  }
  if (session.pendingChunkGroups != null) {
    if (
      typeof session.pendingChunkGroups !== 'object' ||
      Array.isArray(session.pendingChunkGroups)
    ) {
      return false;
    }
    for (const group of Object.values(session.pendingChunkGroups)) {
      if (group == null || typeof group !== 'object' || Array.isArray(group)) {
        return false;
      }
      if (
        typeof group.exerciseEntryId !== 'string' ||
        group.exerciseEntryId.length === 0 ||
        typeof group.count !== 'number' ||
        !Number.isInteger(group.count) ||
        group.count <= 1 ||
        !Array.isArray(group.received) ||
        group.received.some(
          (idx) =>
            typeof idx !== 'number' ||
            !Number.isInteger(idx) ||
            idx < 0 ||
            idx >= group.count
        ) ||
        (group.firstSeenAt != null &&
          (typeof group.firstSeenAt !== 'number' ||
            !Number.isFinite(group.firstSeenAt)))
      ) {
        return false;
      }
    }
  }
  if (
    session.releasedChunkGroups != null &&
    (!Array.isArray(session.releasedChunkGroups) ||
      session.releasedChunkGroups.some((id) => typeof id !== 'string'))
  ) {
    return false;
  }
  if (
    session.armedAt != null &&
    (typeof session.armedAt !== 'number' || !Number.isFinite(session.armedAt))
  ) {
    return false;
  }
  if (session.ownerId != null && typeof session.ownerId !== 'string') {
    return false;
  }
  return true;
}

function fromPersisted(
  session: PersistedSession,
  create: (entryDate: string | null) => WatchTelemetrySessionState
): WatchTelemetrySessionState | null {
  if (!isPersistedSession(session)) return null;
  const next = create(
    typeof session.entryDate === 'string' ? session.entryDate : null
  );
  next.samples = new Map(session.samples ?? []);
  next.energy = new Map(session.energy ?? []);
  next.durations = new Map(session.durations ?? []);
  next.durationFromTimeline = session.durationFromTimeline === true;
  next.handledBatchClientIds = new Set(session.handledBatchClientIds ?? []);
  next.unposted = session.unposted === true;
  next.endedAt = session.endedAt ?? null;
  next.attribution = session.attribution ?? null;
  next.appleZones = Array.isArray(session.appleZones)
    ? session.appleZones
    : null;
  next.appleZoneEntryId =
    typeof session.appleZoneEntryId === 'string'
      ? session.appleZoneEntryId
      : null;
  next.hrSources = new Map(
    (Array.isArray(session.hrSources) ? session.hrSources : []).filter(
      (entry): entry is [string, HeartRateSource | null] =>
        Array.isArray(entry) &&
        typeof entry[0] === 'string' &&
        (entry[1] === 'watch' || entry[1] === 'headphones' || entry[1] === null)
    )
  );
  // A buffer saved before sources were recorded holds samples nothing says
  // the origin of. Mark them unknown, so a reading added later cannot label the
  // whole series.
  for (const [exerciseEntryId, samples] of next.samples) {
    if (samples.length > 0 && !next.hrSources.has(exerciseEntryId)) {
      next.hrSources.set(exerciseEntryId, null);
    }
  }
  if (
    Array.isArray(session.verifiedEntryIds) &&
    session.verifiedEntryIds.length > 0
  ) {
    next.verifiedEntryIds = new Set(session.verifiedEntryIds);
  }
  if (
    session.pendingChunkGroups != null &&
    Object.keys(session.pendingChunkGroups).length > 0
  ) {
    const groups: Record<string, WatchTelemetryPendingChunkGroup> = {};
    for (const [key, group] of Object.entries(session.pendingChunkGroups)) {
      const uniqueReceived = [...new Set(group.received)].sort((a, b) => a - b);
      if (uniqueReceived.length < group.count) {
        groups[key] = {
          exerciseEntryId: group.exerciseEntryId,
          count: group.count,
          received: uniqueReceived,
          ...(typeof group.firstSeenAt === 'number' &&
          Number.isFinite(group.firstSeenAt)
            ? { firstSeenAt: group.firstSeenAt }
            : {}),
        };
      }
    }
    if (Object.keys(groups).length > 0) {
      next.pendingChunkGroups = groups;
    }
  }
  const releasedChunkGroups = normalizeReleasedChunkGroups(
    session.releasedChunkGroups
  );
  if (releasedChunkGroups) {
    next.releasedChunkGroups = releasedChunkGroups;
  }
  if (typeof session.armedAt === 'number' && Number.isFinite(session.armedAt)) {
    next.armedAt = session.armedAt;
  }
  if (typeof session.ownerId === 'string' && session.ownerId.length > 0) {
    next.ownerId = session.ownerId;
  }
  return next;
}

function isInFlightSession(
  inFlightSessions:
    ReadonlySet<string> | ReadonlyMap<string, number> | undefined,
  sessionId: string
): boolean {
  if (!inFlightSessions) return false;
  if (inFlightSessions instanceof Map) {
    return (inFlightSessions.get(sessionId) ?? 0) > 0;
  }
  return inFlightSessions.has(sessionId);
}

export function serializeWatchTelemetry(
  sessions: Map<string, WatchTelemetrySessionState>,
  inFlightSessions?: ReadonlySet<string> | ReadonlyMap<string, number>
): string {
  const persisted: Record<string, PersistedSession> = {};
  for (const [sessionId, session] of sessions) {
    const forceUnposted = isInFlightSession(inFlightSessions, sessionId);
    if (
      !session.unposted &&
      !forceUnposted &&
      session.samples.size === 0 &&
      session.energy.size === 0 &&
      session.durations.size === 0 &&
      (session.pendingChunkGroups == null ||
        Object.keys(session.pendingChunkGroups).length === 0) &&
      (session.releasedChunkGroups == null ||
        session.releasedChunkGroups.length === 0)
    ) {
      continue;
    }
    persisted[sessionId] = toPersisted(session, forceUnposted);
  }
  return JSON.stringify(persisted);
}

export function deserializeWatchTelemetry(
  raw: string | null,
  create: (entryDate: string | null) => WatchTelemetrySessionState
): Map<string, WatchTelemetrySessionState> {
  const sessions = new Map<string, WatchTelemetrySessionState>();
  if (!raw) return sessions;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return sessions;
  }
  if (parsed == null || typeof parsed !== 'object') return sessions;
  for (const [sessionId, value] of Object.entries(
    parsed as Record<string, PersistedSession>
  )) {
    if (value == null || typeof value !== 'object') continue;
    const restored = fromPersisted(value, create);
    if (restored) sessions.set(sessionId, restored);
  }
  return sessions;
}

/**
 * Copies saved sessions into the live map. Returns true when the merge
 * leaves telemetry the server has not accepted. A saved snapshot that adds
 * nothing new does not re-arm `unposted`, so a late read cannot undo a
 * flush that just succeeded.
 */
export function mergeWatchTelemetry(
  sessions: Map<string, WatchTelemetrySessionState>,
  saved: Map<string, WatchTelemetrySessionState>,
  create: (entryDate: string | null) => WatchTelemetrySessionState
): boolean {
  let shouldFlush = false;
  for (const [sessionId, incoming] of saved) {
    let target = sessions.get(sessionId);
    const created = target == null;
    if (!target) {
      target = create(incoming.entryDate);
      sessions.set(sessionId, target);
    }
    const empty =
      target.samples.size === 0 &&
      target.energy.size === 0 &&
      target.durations.size === 0;
    let mergedNewTelemetry = false;

    for (const [exerciseEntryId, samples] of incoming.samples) {
      const existing = target.samples.get(exerciseEntryId) ?? [];
      const seen = new Set(existing.map((sample) => sample.t));
      const added = samples.filter(
        (sample) => sample?.t && !seen.has(sample.t)
      );
      if (added.length > 0) {
        target.samples.set(exerciseEntryId, existing.concat(added));
        mergedNewTelemetry = true;
      }
    }
    if (mergeEnergy(target, incoming)) mergedNewTelemetry = true;
    if (incoming.durationFromTimeline && !target.durationFromTimeline) {
      target.durationFromTimeline = true;
      target.durations = new Map(incoming.durations);
      mergedNewTelemetry = true;
    } else if (!target.durationFromTimeline) {
      for (const [exerciseEntryId, minutes] of incoming.durations) {
        const previous = target.durations.get(exerciseEntryId) ?? 0;
        if (minutes > previous) {
          target.durations.set(exerciseEntryId, minutes);
          mergedNewTelemetry = true;
        }
      }
    }
    for (const clientId of incoming.handledBatchClientIds) {
      target.handledBatchClientIds.add(clientId);
    }
    if (target.entryDate == null) target.entryDate = incoming.entryDate;
    if (target.endedAt == null) target.endedAt = incoming.endedAt;
    if (target.attribution == null) target.attribution = incoming.attribution;
    for (const [exerciseEntryId, source] of incoming.hrSources) {
      if (!target.hrSources.has(exerciseEntryId)) {
        target.hrSources.set(exerciseEntryId, source);
      } else if (target.hrSources.get(exerciseEntryId) !== source) {
        target.hrSources.set(exerciseEntryId, null);
      }
    }
    if (target.armedAt == null && incoming.armedAt != null) {
      target.armedAt = incoming.armedAt;
    }
    if (!target.ownerId && incoming.ownerId) {
      target.ownerId = incoming.ownerId;
    }
    if (incoming.verifiedEntryIds && incoming.verifiedEntryIds.size > 0) {
      if (!target.verifiedEntryIds) {
        target.verifiedEntryIds = new Set(incoming.verifiedEntryIds);
      } else {
        for (const id of incoming.verifiedEntryIds) {
          target.verifiedEntryIds.add(id);
        }
      }
    }
    let completedChunkGroup = false;
    if (
      incoming.releasedChunkGroups &&
      incoming.releasedChunkGroups.length > 0
    ) {
      const mergedReleased = normalizeReleasedChunkGroups([
        ...(target.releasedChunkGroups ?? []),
        ...incoming.releasedChunkGroups,
      ]);
      target.releasedChunkGroups = mergedReleased;
      if (target.pendingChunkGroups && mergedReleased) {
        const releasedSet = new Set(mergedReleased);
        const remaining: Record<string, WatchTelemetryPendingChunkGroup> = {};
        let droppedAny = false;
        for (const [key, group] of Object.entries(target.pendingChunkGroups)) {
          if (releasedSet.has(key)) {
            droppedAny = true;
          } else {
            remaining[key] = group;
          }
        }
        if (droppedAny) {
          target.pendingChunkGroups =
            Object.keys(remaining).length > 0 ? remaining : undefined;
          completedChunkGroup = true;
        }
      }
    }
    const targetReleasedSet =
      target.releasedChunkGroups && target.releasedChunkGroups.length > 0
        ? new Set(target.releasedChunkGroups)
        : null;
    if (
      incoming.pendingChunkGroups &&
      Object.keys(incoming.pendingChunkGroups).length > 0
    ) {
      const mergedGroups: Record<string, WatchTelemetryPendingChunkGroup> = {
        ...(target.pendingChunkGroups ?? {}),
      };
      for (const [key, group] of Object.entries(incoming.pendingChunkGroups)) {
        if (targetReleasedSet?.has(key)) {
          delete mergedGroups[key];
          continue;
        }
        const existingGroup = mergedGroups[key];
        const received = new Set<number>([
          ...(existingGroup?.received ?? []),
          ...group.received,
        ]);
        const count = Math.max(existingGroup?.count ?? 0, group.count);
        if (received.size >= count) {
          delete mergedGroups[key];
          completedChunkGroup = true;
        } else {
          const firstSeenAt =
            existingGroup?.firstSeenAt != null && group.firstSeenAt != null
              ? Math.min(existingGroup.firstSeenAt, group.firstSeenAt)
              : (existingGroup?.firstSeenAt ?? group.firstSeenAt);
          mergedGroups[key] = {
            exerciseEntryId: group.exerciseEntryId,
            count,
            received: [...received].sort((a, b) => a - b),
            ...(firstSeenAt != null ? { firstSeenAt } : {}),
          };
        }
      }
      target.pendingChunkGroups =
        Object.keys(mergedGroups).length > 0 ? mergedGroups : undefined;
    }
    if (
      (target.verifiedEntryIds && target.verifiedEntryIds.size > 0) ||
      target.pendingChunkGroups != null ||
      completedChunkGroup
    ) {
      for (const [exerciseEntryId, samples] of target.samples) {
        if (samples.length > 1) {
          samples.sort((a, b) => {
            const ta = Date.parse(a.t);
            const tb = Date.parse(b.t);
            if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
              return ta - tb;
            }
            return a.t.localeCompare(b.t);
          });
          target.samples.set(exerciseEntryId, samples);
        }
      }
    }
    if (completedChunkGroup) {
      mergedNewTelemetry = true;
      target.unposted = true;
      shouldFlush = true;
    } else if (incoming.unposted && (created || empty || mergedNewTelemetry)) {
      target.unposted = true;
      shouldFlush = true;
    }
  }
  return shouldFlush;
}

/**
 * Energy is a sum of per-batch deltas. `max` drops whichever side is smaller,
 * which is the batch that arrived after relaunch and before this read.
 * Adding both doubles calories when one side's batches are already in the
 * other total, so that case keeps the total that already includes both.
 */
function mergeEnergy(
  target: WatchTelemetrySessionState,
  incoming: WatchTelemetrySessionState
): boolean {
  const incomingHasIds = incoming.handledBatchClientIds.size > 0;
  const targetHasIds = target.handledBatchClientIds.size > 0;
  let incomingNovel = false;
  let targetNovel = false;
  if (incomingHasIds && targetHasIds) {
    for (const id of incoming.handledBatchClientIds) {
      if (!target.handledBatchClientIds.has(id)) incomingNovel = true;
    }
    for (const id of target.handledBatchClientIds) {
      if (!incoming.handledBatchClientIds.has(id)) targetNovel = true;
    }
    if (!incomingNovel && !targetNovel) {
      let changed = false;
      for (const [exerciseEntryId, kcal] of incoming.energy) {
        if ((target.energy.get(exerciseEntryId) ?? 0) === 0 && kcal !== 0) {
          target.energy.set(exerciseEntryId, kcal);
          changed = true;
        }
      }
      return changed;
    }
    // Saved total already includes the live batches, or the reverse.
    // Adding would count those batches twice.
    if (incomingNovel && !targetNovel) {
      let changed = false;
      for (const [exerciseEntryId, kcal] of incoming.energy) {
        if (target.energy.get(exerciseEntryId) !== kcal) {
          target.energy.set(exerciseEntryId, kcal);
          changed = true;
        }
      }
      return changed;
    }
    if (!incomingNovel && targetNovel) return false;
  }

  // Both sides have an id the other lacks, so the totals are added. The
  // bridge ignores batches until the saved buffer is merged, so the live side
  // only holds batches the saved side never saw. A batch counted in both
  // would need to reach the map before the merge, which the bridge prevents.
  let changed = false;
  for (const [exerciseEntryId, kcal] of incoming.energy) {
    const previous = target.energy.get(exerciseEntryId) ?? 0;
    if (kcal === 0) continue;
    target.energy.set(exerciseEntryId, previous + kcal);
    changed = true;
  }
  return changed;
}

export async function readWatchTelemetry(
  create: (entryDate: string | null) => WatchTelemetrySessionState,
  ownerId: string | null
): Promise<Map<string, WatchTelemetrySessionState>> {
  // A buffer under the bare key came from a build before buffers were split
  // per config. Nothing records which config wrote it, so no config may claim
  // it. It only existed on development builds.
  await AsyncStorage.removeItem(STORAGE_KEY);
  if (!ownerId) return new Map();
  const raw = await AsyncStorage.getItem(bufferKey(ownerId));
  if (!raw) return new Map();
  // A value written before encryption starts with '{'. Read it once; the
  // next write replaces it with ciphertext. A keychain or decrypt failure
  // throws, so the caller does not replace the stored buffer with empty.
  const json = raw.startsWith('{') ? raw : await openSealed(raw);
  const restored = deserializeWatchTelemetry(json, create);
  for (const session of restored.values()) {
    if (
      !session.ownerId &&
      session.verifiedEntryIds &&
      session.verifiedEntryIds.size > 0
    ) {
      session.ownerId = ownerId;
    }
  }
  return restored;
}

/**
 * Forgets a server config's telemetry: its saved buffer, and the native-queue
 * batches stamped with it. Used when the config is deleted, and when the
 * signed-in account changes, since the next account may use the same config
 * and must not restore or post the previous account's samples.
 */
export async function deleteWatchTelemetryForConfig(
  ownerId: string
): Promise<void> {
  // Invalidate in-flight detached storage producers for this config and drain
  // their pending writes before removing the keys, leaving other configs alone.
  detachedStorageGenerationByConfig.set(
    ownerId,
    (detachedStorageGenerationByConfig.get(ownerId) ?? 0) + 1
  );
  await (detachedStorageWriteChainByConfig.get(ownerId) ?? Promise.resolve());
  // A write already queued for this config would recreate the buffer.
  await writeChain;
  await AsyncStorage.removeItem(bufferKey(ownerId));
  await AsyncStorage.removeItem(watchDetachedWorkoutOpsKey(ownerId));
  await AsyncStorage.removeItem(watchDetachedRevChainKey(ownerId));
  await AsyncStorage.removeItem(watchDetachedStopConflictsKey(ownerId));
  await deleteWatchRunsForConfig(ownerId);
  if (
    !WatchConnectivity ||
    typeof WatchConnectivity.pendingHeartRateBatches !== 'function'
  ) {
    return;
  }
  const pending = await WatchConnectivity.pendingHeartRateBatches();
  const ids = pending
    .filter((batch) => batch.ownerId === ownerId)
    .map((batch) => batch.clientId || batch.queueId)
    .filter((id): id is string => Boolean(id));
  if (ids.length > 0) await WatchConnectivity.ackHeartRateBatches(ids);
}

let writeChain: Promise<void> = Promise.resolve();

/** Resolves when every write started so far has finished. */
export function settleWatchTelemetryWrites(): Promise<void> {
  return writeChain;
}

export async function writeWatchTelemetry(
  sessions: Map<string, WatchTelemetrySessionState>,
  ownerId: string | null,
  inFlightSessions?: ReadonlySet<string> | ReadonlyMap<string, number>
): Promise<void> {
  // No active config means nowhere to post, so nothing is saved. The native
  // queue keeps the batches, and none of them are acked.
  if (!ownerId) {
    throw new Error('Watch telemetry has no owning server config');
  }
  // Snapshot now, but persist in call order. Two flushes in flight used to
  // race on AsyncStorage, and the older unposted snapshot could land last.
  // The key is the config that owned the snapshot, so a switch cannot
  // write this config's samples into the next one's buffer.
  const key = bufferKey(ownerId);
  const serialized = serializeWatchTelemetry(sessions, inFlightSessions);
  const run = writeChain.then(async () => {
    if (serialized === '{}') {
      await AsyncStorage.removeItem(key);
      return;
    }
    await AsyncStorage.setItem(key, await seal(serialized));
  });
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

let keyPromise: Promise<AESEncryptionKey> | null = null;

/**
 * The buffer is a whole workout of samples, which is too large for
 * SecureStore. The AES key lives in the keychain (and is not backed up);
 * AsyncStorage holds only the ciphertext.
 */
function telemetryKey(): Promise<AESEncryptionKey> {
  if (!keyPromise) {
    keyPromise = loadOrCreateKey().catch((error) => {
      keyPromise = null;
      throw error;
    });
  }
  return keyPromise;
}

async function loadOrCreateKey(): Promise<AESEncryptionKey> {
  const existing = await SecureStore.getItemAsync(KEY_STORE, keyStoreOptions);
  if (existing) return AESEncryptionKey.import(existing, 'base64');
  const key = await AESEncryptionKey.generate();
  await SecureStore.setItemAsync(
    KEY_STORE,
    await key.encoded('base64'),
    keyStoreOptions
  );
  return key;
}

async function seal(plaintext: string): Promise<string> {
  const key = await telemetryKey();
  const sealed = await aesEncryptAsync(
    new TextEncoder().encode(plaintext),
    key
  );
  const combined = await sealed.combined('base64');
  if (typeof combined !== 'string') {
    throw new Error('Watch telemetry seal was not base64');
  }
  return combined;
}

/** Clears the cached key so a test can force the next read to hit SecureStore. */
export function __resetWatchTelemetryKeyForTests(): void {
  keyPromise = null;
}

async function openSealed(stored: string): Promise<string> {
  // A keychain failure must reject. Returning null looks like an empty
  // buffer, and the caller would then delete the ciphertext.
  const key = await telemetryKey();
  try {
    const bytes = (await aesDecryptAsync(
      AESSealedData.fromCombined(stored),
      key
    )) as Uint8Array;
    return new TextDecoder().decode(bytes);
  } catch {
    throw new Error('Watch telemetry could not be decrypted');
  }
}
