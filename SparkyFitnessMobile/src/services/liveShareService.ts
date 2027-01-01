import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  LIVE_SHARE_SEND_INTERVAL_MS,
  isOnLiveShareTrail,
  type CreateLiveShareBody,
} from '@workspace/shared';
import { summarizeRecording } from '../utils/gpsRecording';
import {
  createLiveShare,
  deleteLiveShare,
  finishLiveShare,
  sendLivePosition,
} from './api/liveShareApi';
import { ApiError } from './api/errors';
import {
  elapsedSeconds,
  getGpsRecordingSnapshot,
  hydrate,
  subscribeGpsRecording,
  type RecordingSession,
} from './gpsRecordingService';
import { addLog } from './LogService';
import {
  getActiveServerConfig,
  getAllServerConfigs,
  type ServerConfig,
} from './storage';

/**
 * Sends the newest position of a phone recording to a live location link.
 *
 * It only listens to the recording, which never waits for it: nothing here
 * runs on the recording's own queue, and a failure stays here. Positions are
 * never kept for later, so this is not the offline queue; a send that fails is
 * dropped and the next one replaces it. Only the wish to end a share is kept
 * and tried again, because that is what erases the position on the server.
 */

/** Holds the link, so it is in the keychain and never in a log or AsyncStorage. */
const STORE_KEY = 'live_share';
const STORE_OPTIONS = {
  // The location task runs with the screen locked.
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};
const RETRY_END_MS = 30_000;

export interface LiveShare {
  id: string;
  url: string;
  /** Epoch ms. */
  expiresAt: number;
  /** The server that made the link, which may not be the active one later. */
  serverConfigId: string;
  /** Null until a recording starts. */
  recordingId: string | null;
  /** Ending, but the server has not confirmed it yet. */
  ending?: 'finish' | 'stop';
}

let share: LiveShare | null = null;
let loading: Promise<void> | null = null;
let loaded = false;
let lastSentAt = 0;
let lastPointAt = 0;
let lastPaused: boolean | null = null;
// Whether the last position sent was on the trail: a return from the hidden
// start area begins a new line instead of joining across it.
let lastOnTrail: boolean | null = null;
/** The link being made, so Start and the setup card share one request. */
let creation: Promise<LiveShare> | null = null;
let creationSawSession = false;
/** Bumped to drop a link whose answer has not come back yet. */
let creationGeneration = 0;
/** A cancelled creation, until it has settled and removed its own link. */
let cancelledCreation: Promise<unknown> | null = null;
let running: Promise<void> | null = null;
let runAgain = false;
let sending: AbortController | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const getShare = (): LiveShare | null => share;

/** An error for the log without its text, which could hold the link. */
function describe(error: unknown): string {
  if (error instanceof ApiError) return `status ${error.statusCode}`;
  return error instanceof Error ? error.name : 'unknown error';
}

async function setShare(next: LiveShare | null): Promise<void> {
  share = next;
  listeners.forEach((listener) => listener());
  try {
    if (next) {
      await SecureStore.setItemAsync(
        STORE_KEY,
        JSON.stringify(next),
        STORE_OPTIONS
      );
    } else {
      await SecureStore.deleteItemAsync(STORE_KEY);
    }
  } catch (error) {
    addLog(`[Live Share] Could not store: ${describe(error)}`, 'WARNING');
  }
}

/** Picks up a share an earlier run of the app left behind. */
function load(): Promise<void> {
  loading ??= (async () => {
    try {
      const raw = await SecureStore.getItemAsync(STORE_KEY);
      if (raw && !share) {
        share = JSON.parse(raw) as LiveShare;
        listeners.forEach((listener) => listener());
      }
      loaded = true;
    } catch (error) {
      // Read again next time: a locked phone may not have its keychain yet.
      loading = null;
      addLog(`[Live Share] Could not load: ${describe(error)}`, 'WARNING');
    }
  })();
  return loading;
}

const configOf = async (current: LiveShare): Promise<ServerConfig | null> =>
  (await getAllServerConfigs()).find(
    (config) => config.id === current.serverConfigId
  ) ?? null;

/** Whether the server says the link is gone, rather than being unreachable. */
const isGone = (error: unknown): boolean =>
  error instanceof ApiError && error.statusCode === 404;

/** Sharing is switched off on the server: the row is still there, unended. */
const isDisabled = (error: unknown): boolean =>
  error instanceof ApiError && error.statusCode === 403;

function retryEndLater(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void run(), RETRY_END_MS);
}

async function end(current: LiveShare): Promise<void> {
  try {
    const config = await configOf(current);
    // Without its server the row cannot be ended: keep trying until the link
    // expires, rather than report an end that has not happened.
    if (!config) {
      retryEndLater();
      return;
    }
    await (current.ending === 'stop' ? deleteLiveShare : finishLiveShare)(
      config,
      current.id
    );
    await setShare(null);
  } catch (error) {
    if (isGone(error)) {
      await setShare(null);
      return;
    }
    // Also while sharing is switched off: the row is ended once it is on again.
    retryEndLater();
  }
}

async function send(
  current: LiveShare,
  session: RecordingSession
): Promise<void> {
  const { points } = getGpsRecordingSnapshot();
  const newest = points[points.length - 1];
  const paused = session.status === 'paused';
  const now = Date.now();
  // Only a position the server does not have yet; the age on the page is that
  // of the position, not of the last message.
  const fresh = newest && newest.t > lastPointAt ? newest : null;
  const due = fresh !== null && now - lastSentAt >= LIVE_SHARE_SEND_INTERVAL_MS;
  if (!due && paused === lastPaused) return;

  const config = await configOf(current);
  if (!config) return;
  lastSentAt = now;
  lastPaused = paused;
  const onTrail = fresh ? isOnLiveShareTrail(points[0], fresh) : false;
  // The break stays pending until a position on the trail has been delivered.
  const trailGap = onTrail && lastOnTrail === false;
  if (fresh) lastPointAt = fresh.t;
  // Stop sharing may have been pressed while the config was read.
  if (getShare()?.ending) return;
  sending = new AbortController();
  try {
    await sendLivePosition(
      config,
      current.id,
      {
        activity: session.activity,
        position: fresh ? { lat: fresh.lat, lon: fresh.lon } : null,
        position_age_seconds: fresh
          ? Math.min(86_400, Math.max(0, Math.round((now - fresh.t) / 1000)))
          : 0,
        on_trail: onTrail,
        trail_gap: trailGap,
        paused,
        elapsed_seconds: Math.max(0, Math.floor(elapsedSeconds(session, now))),
        distance_meters: Math.round(summarizeRecording(points).distanceMeters),
      },
      sending.signal
    );
    if (fresh) lastOnTrail = onTrail;
  } catch (error) {
    // Anything else is dropped on purpose: the next position replaces it.
    if (isGone(error)) await setShare(null);
    // Switched off on the server: the row stays, so it is ended when it can be.
    else if (isDisabled(error)) await setShare({ ...current, ending: 'stop' });
  } finally {
    sending = null;
  }
}

/** Why a share should end now, or null while it should go on. */
function shouldFinish(
  current: LiveShare,
  session: RecordingSession | null
): boolean {
  // Made before the recording starts: it waits for one.
  if (!session) return current.recordingId !== null;
  return (
    session.status === 'finished' ||
    session.indoor === true ||
    (current.recordingId !== null && current.recordingId !== session.id)
  );
}

async function step(): Promise<void> {
  await load();
  if (!share) return;
  // A woken app must not take "not loaded yet" for "no recording".
  await hydrate();
  const { session } = getGpsRecordingSnapshot();
  let current = getShare();
  if (!current) return;

  if (Date.now() >= current.expiresAt) {
    await setShare(null);
    return;
  }
  if (!current.ending) {
    if (shouldFinish(current, session)) {
      await setShare({ ...current, ending: 'finish' });
    } else if (session && current.recordingId === null) {
      // A link made on another server is not for this recording.
      const active = await getActiveServerConfig();
      // Stop may have been pressed while the configuration was read.
      const latest = getShare();
      if (latest && latest.id === current.id && !latest.ending) {
        await setShare(
          active?.id === latest.serverConfigId
            ? { ...latest, recordingId: session.id }
            : { ...latest, ending: 'stop' }
        );
      }
    }
    current = getShare();
    if (!current) return;
  }
  if (current.ending) await end(current);
  else if (session) await send(current, session);
}

function run(): Promise<void> {
  if (running) {
    runAgain = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        runAgain = false;
        await step();
      } while (runAgain);
    } catch (error) {
      addLog(`[Live Share] Failed: ${describe(error)}`, 'WARNING');
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Follows the recording. Called once at launch, also when a fix wakes the app. */
export function initLiveShare(): void {
  subscribeGpsRecording(() => {
    // A link still being made for a recording that is gone is not wanted.
    if (creation) {
      if (getGpsRecordingSnapshot().session) creationSawSession = true;
      else if (creationSawSession) cancelLiveShareCreation();
    }
    // Almost always the case: nothing is shared.
    if (loaded && !share) return;
    void run();
  });
  AppState.addEventListener('change', (state) => {
    if (state === 'active' && (!loaded || share)) void run();
  });
  void run();
}

/** Thrown when sharing was switched off while the link was being made. */
export class LiveShareCancelled extends Error {
  constructor() {
    super('Sharing was switched off');
    this.name = 'LiveShareCancelled';
  }
}

/** Drops a link still being made: the answer is deleted when it arrives. */
export function cancelLiveShareCreation(): void {
  creationGeneration += 1;
  // A new link waits for this one to settle: the server does not order the two
  // creates, and the late one would otherwise remove the newer row.
  if (creation) cancelledCreation = creation.catch(() => undefined);
  creation = null;
}

/** Makes a link. While one is being made, a second request gets the same. */
export function startLiveShare(body: CreateLiveShareBody): Promise<LiveShare> {
  if (creation) return creation;
  const generation = creationGeneration;
  creationSawSession = getGpsRecordingSnapshot().session != null;
  const promise: Promise<LiveShare> = (async () => {
    await load();
    const config = await getActiveServerConfig();
    if (!config) throw new Error('No server is connected');
    await cancelledCreation;
    const created = await createLiveShare(config, body);
    if (generation !== creationGeneration) {
      await deleteLiveShare(config, created.id).catch(() => undefined);
      throw new LiveShareCancelled();
    }
    lastSentAt = 0;
    lastPointAt = 0;
    lastPaused = null;
    lastOnTrail = null;
    const next: LiveShare = {
      id: created.id,
      url: created.url,
      expiresAt: Date.parse(created.expires_at),
      serverConfigId: config.id,
      recordingId: null,
    };
    await setShare(next);
    void run();
    return next;
  })().finally(() => {
    if (creation === promise) creation = null;
  });
  creation = promise;
  return promise;
}

/**
 * Stops sharing. Nothing more is sent from this moment; false when the server
 * could not be told yet, which is then tried again until it works.
 */
export async function stopLiveShare(): Promise<boolean> {
  cancelLiveShareCreation();
  await load();
  if (!share) return true;
  await setShare({ ...share, ending: 'stop' });
  sending?.abort();
  await run();
  return share === null;
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useLiveShare(): LiveShare | null {
  return useSyncExternalStore(subscribe, getShare, getShare);
}

export function resetLiveShareForTests(): void {
  if (retryTimer) clearTimeout(retryTimer);
  share = null;
  loading = null;
  loaded = false;
  lastSentAt = 0;
  lastPointAt = 0;
  lastPaused = null;
  lastOnTrail = null;
  creation = null;
  creationSawSession = false;
  creationGeneration = 0;
  cancelledCreation = null;
  running = null;
  runAgain = false;
  sending = null;
  retryTimer = null;
}
