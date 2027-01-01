import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as LocationNext from 'expo-location/next';
import * as TaskManager from 'expo-task-manager';
import i18n from '../localization/i18n';
import { addLog } from './LogService';
import { deleteExerciseEntry } from './api/exerciseApi';
import { ApiError } from './api/errors';
import { queryClient } from '../hooks/queryClient';
import { invalidateExerciseCache } from '../hooks/invalidateExerciseCache';
import { toLocalDateString } from '../utils/dateUtils';
import {
  beginRecordingCues,
  endRecordingCues,
  speakRecordingCue,
  stopRecordingCues,
} from './recordingCues';
import {
  acceptFix,
  computeLaps,
  computeSplits,
  currentPaceSecondsPerUnit,
  haversineMeters,
  paceSecondsPerUnit,
  summarizeRecording,
  type RawFix,
  type RecordedPoint,
  type RecordingActivity,
} from '../utils/gpsRecording';
import { programSpokenCues } from '../utils/programCues';
import { isStepActivity, type FormMetrics } from '../utils/stride';
import { captureStepCounterBaseline } from './stepCounter';
import {
  isAndroidPlatform,
  usesFrameworkLocation,
} from './location/deviceLocation';
import {
  INITIAL_AUTO_PAUSE_STATE,
  stepAutoPause,
  type AutoPauseState,
} from '../utils/autoPause';
import {
  type AppleWorkoutZoneDuration,
  advanceIntervalCursor,
  INITIAL_HEART_RATE_ALERT_STATE,
  INITIAL_INTERVAL_CURSOR,
  INITIAL_PACE_ALERT_STATE,
  intervalPosition,
  isValidIntervalPlan,
  normalizeHeartRateBand,
  normalizePaceBand,
  planHasDistanceSteps,
  stepHeartRateAlert,
  raceCourseMeters,
  stepPaceAlert,
  type FitnessTestType,
  zone2LiveBand,
  type HeartRateAlertState,
  type HeartRateBand,
  type IntervalCursor,
  type IntervalPlan,
  type PaceAlertState,
  type PaceBand,
  type RacePacePlan,
} from '@workspace/shared';
import { newUuid } from '../utils/ids';
import { fireImpactHaptic } from './haptics';
import {
  checkInCue,
  cueUnitMeters,
  eventCue,
  finishCue,
  halfwayCue,
  intervalCue,
  lastMinuteCue,
  milestoneCue,
  stepCountdownCue,
  stepWarningCue,
  intervalsDoneCue,
  heartRateAlertCue,
  intervalToGoCue,
  STEP_TO_GO_MIN_METERS,
  stepToGoMeters,
  lapCue,
  paceAlertCue,
  splitCue,
  type CueEvent,
  type CueUnit,
} from '../utils/recordingCues';
import {
  pacerDoneCue,
  pacerSplitCue,
  pacerStateCue,
  raceClockSeconds,
  readRacePacer,
  type RecordingPacer,
} from '../utils/racePacer';
import {
  CHECK_IN_CHOICES,
  INITIAL_COACHING_STATE,
  RACE_MILESTONES_METERS,
  nextCoachingCues,
  type CoachingState,
} from '../utils/coachingCues';

/**
 * Records a walk, run or ride from the phone's GPS.
 *
 * On iOS and Android with Google Play Services, a location task
 * (`expo-location` on `expo-task-manager`) receives the fixes, so recording
 * carries on with the screen locked: a foreground service on Android, the
 * `location` background mode on iOS. Android phones without Play Services use
 * `expo-location/next`: a position watcher with a foreground-service
 * background session. Both paths start while the app is on screen, so only
 * the while-using-the-app permission is needed.
 *
 * Every accepted fix is written to AsyncStorage in small chunks as it
 * arrives. A dropped connection never touches the track (nothing is sent until
 * the person finishes), and an app killed mid-recording leaves the session and
 * its points on disk for `hydrate()` to pick up.
 */

export const GPS_RECORDING_TASK_NAME = 'sparky-gps-recording';

const SESSION_KEY = '@SparkyFitness/gpsRecording/session';
const AUTO_PAUSE_PREF_KEY = '@SparkyFitness/gpsRecording/autoPause';
const AUDIO_CUES_PREF_KEY = '@SparkyFitness/gpsRecording/audioCues';
const HEART_RATE_KEY = '@SparkyFitness/gpsRecording/heartRate';
const chunkKey = (index: number) =>
  `@SparkyFitness/gpsRecording/chunk/${index}`;
/** Marks a framework background session that still has to be stopped. */
const FRAMEWORK_SESSION_KEY = '@SparkyFitness/gpsRecording/frameworkSession';
/** Points per stored chunk: bounds how much is rewritten on each fix. */
const CHUNK_SIZE = 100;

export type RecordingStatus = 'recording' | 'paused' | 'finished';

export interface RecordingSession {
  id: string;
  activity: RecordingActivity;
  status: RecordingStatus;
  /** Epoch ms of the first Start press. */
  startedAt: number;
  /** Epoch ms the recording ended (finished status only). */
  finishedAt: number | null;
  /** Epoch ms the current pause began (paused status only). */
  pausedAt: number | null;
  /** Total time spent paused before the current pause, in ms. */
  pausedMs: number;
  /**
   * Set when the session paused at least once, including a finish while
   * paused. The final pause is not added to `pausedMs`, so that field alone
   * cannot say whether a finished session ever stopped.
   */
  hadPause?: boolean;
  /** Current stretch; goes up on every resume. */
  seg: number;
  /**
   * Epoch ms when the current segment started after a resume on the
   * framework path. A fix measured before it is not part of the route, even
   * when its queued ingestion runs after the resume.
   */
  segmentStartAt?: number;
  /** Whether the recording pauses itself when the person stops moving. */
  autoPause?: boolean;
  /** True while paused by auto-pause rather than by the person. */
  autoPaused?: boolean;
  /** Speak split times and pauses; the unit the splits are announced in. */
  audioCues?: CueUnit;
  /** Epoch ms of each press of the Lap button, oldest first. */
  laps?: number[];
  /** Full splits already announced, so a restored session does not repeat one. */
  cuedSplits?: number;
  /**
   * Future mark whose trailing partial lap was already announced. While it is
   * still at or beyond the newest fix, another late press must not say it again.
   */
  cuedPartialLapMark?: number;
  /**
   * An interval plan. `cued` is the index of the last step started (-1
   * before the first), so a restored session never repeats a cue. `cursor`
   * is where the current step began (clock and distance), which a distance
   * step needs; absent on sessions saved by an earlier build, whose plans
   * were all timed.
   */
  intervals?: {
    plan: IntervalPlan;
    cued: number;
    cursor?: IntervalCursor;
    /** The distance step whose "to go" cue was said, so it is said once. */
    toGoCued?: number;
  };
  /**
   * Minutes between spoken check-ins (time, distance, pace); absent for none.
   * Said only with voice cues on.
   */
  checkInMinutes?: number;
  /** Which coaching cues were already said, so a restore never repeats one. */
  coaching?: CoachingState;
  /** The program workout this recording is, so finishing it can tick it off. */
  program?: { id: string; index: number };
  /** The fitness test this recording is, so saving it can work out the result. */
  fitnessTest?: FitnessTestType;
  /**
   * A pace band to stay inside: the phone buzzes, and speaks when voice cues
   * are on, after the pace has been outside it for a few seconds.
   */
  paceBand?: PaceBand;
  /** A race being run to a goal time. */
  pacer?: RecordingPacer;
  /** A heart-rate range to stay inside, read from a paired watch. */
  heartRateBand?: HeartRateBand;
  /**
   * The runner turned the pace alert off mid-run, which also silences the
   * ranges on a plan's own steps. Absent means on.
   */
  paceStepsOff?: boolean;
  /** Likewise for the heart-rate alert. */
  heartRateStepsOff?: boolean;
  /**
   * The diary entry's id, made when the recording starts and sent with the
   * create, so saving the run twice (a lost answer, an upload queued after a
   * timeout) never makes a second entry. Absent on sessions saved by an
   * earlier build.
   */
  entryClientId?: string;
  /** Set once the diary entry exists, so a retried save never duplicates it. */
  savedEntryId: string | null;
  /**
   * The cadence and stride put on that entry, kept so a retry after a failed
   * track upload can still show them instead of measuring again.
   */
  savedForm?: FormMetrics | null;
  /**
   * `false` from the moment the entry exists until every part of the save
   * went through (the entry, its route and a fitness test), then `true`.
   * `savedEntryId` alone is also set by a save that failed half-way, so a
   * Discard uses this to tell the two apart: it deletes only an entry whose
   * save is known to be unfinished (`false`), never one saved in full, which a
   * session left behind by a failed clear or an app killed after the save
   * still holds. Absent on a session saved by a build from before the flag:
   * that one cannot be told apart, so it is kept, as it always was.
   */
  saveComplete?: boolean;
  /**
   * A treadmill or other indoor session: no location task and no route, just
   * the clock (and a paired watch's heart rate). Absent on sessions saved by
   * an earlier build, which were all outdoors.
   */
  indoor?: boolean;
  /**
   * The location provider saved with this outdoor recording. A framework
   * recording keeps that provider after a relaunch; a legacy recording falls
   * back to it when Play Services is unavailable on the new launch.
   */
  locationProvider?: 'framework' | 'legacy';
  /**
   * Notification shown by the Android foreground service when this recording
   * uses the framework path. Kept for legacy recordings too so a launch
   * without Play Services can hand capture over, and kept across relaunches
   * so hydration can start the background session again after the app was
   * killed between saving the session and starting it.
   */
  notification?: { title: string; body: string };
  /**
   * Android hardware step counter (steps since boot) when this walk or run
   * started. Finish subtracts a new reading. Absent on iOS, on a ride, and
   * when the counter could not be read. A reboot resets it.
   */
  stepCounterAtStart?: number;
}

/** One heart-rate reading from a paired watch during the recording. */
export interface RecordedHeartRate {
  /** Epoch ms. */
  t: number;
  bpm: number;
}

interface StoredHeartRate {
  samples: RecordedHeartRate[];
  /** Batches already taken, so a re-delivered queued batch is not added twice. */
  batchIds: string[];
}

/** Batch ids remembered; far more than a recording ever produces. */
const MAX_BATCH_IDS = 500;

export interface RecordingSnapshot {
  session: RecordingSession | null;
  points: readonly RecordedPoint[];
}

export class RecordingPermissionError extends Error {
  constructor(
    readonly reason: 'denied' | 'services-disabled',
    message: string
  ) {
    super(message);
    this.name = 'RecordingPermissionError';
  }
}

/** A Discard asked for while that recording is still being saved. */
export class RecordingSaveInProgressError extends Error {
  constructor() {
    super('The recording is still being saved');
    this.name = 'RecordingSaveInProgressError';
  }
}

/** A Save asked for while that recording is being discarded. */
export class RecordingDiscardInProgressError extends Error {
  constructor() {
    super('The recording is being discarded');
    this.name = 'RecordingDiscardInProgressError';
  }
}

let session: RecordingSession | null = null;
let points: RecordedPoint[] = [];
// The recording a save is running for. A Discard of it waits for nothing: it
// is refused, so it cannot delete an entry the save is still finishing.
let savingSessionId: string | null = null;
// The recording a Discard is running for. A Save of it is refused meanwhile,
// so it cannot reuse the entry the discard is deleting.
let discardingSessionId: string | null = null;
let snapshot: RecordingSnapshot = { session: null, points: [] };
let heartRate: StoredHeartRate = { samples: [], batchIds: [] };
/** Saved entry ids by recording, for Apple zones that arrive after the session is cleared. */
const savedEntriesBySession = new Map<string, string>();
const MAX_SAVED_ENTRY_IDS = 5;
// Recordings the person discarded, so the watch bridge can tell them from a
// saved one after the session has left the store. A discard that deletes a
// half-saved entry publishes `savedEntryId: null` first, but the bridge does
// not have to render in between, so this is what it relies on. A discard that
// kept a fully saved entry is not in here: the watch is told it was saved.
const discardedSessionIds = new Set<string>();
/** Apple's zone group for the recording, held until the diary entry can take it. */
let appleZonesForSession: {
  sessionId: string;
  zones: AppleWorkoutZoneDuration[];
} | null = null;
let hydrated: Promise<void> | null = null;
// The position watcher used on Android phones without Google Play Services.
let frameworkWatch: LocationNext.PositionWatchHandle | null = null;
// Detector memory for auto-pause. Not persisted: after a relaunch it just
// starts watching again.
let autoPauseState: AutoPauseState = INITIAL_AUTO_PAUSE_STATE;
// What the fixes auto-pause looked at carried, logged once at Finish so a
// recording that never paused can be explained from the app log.
let autoPauseFixStats = { withSpeed: 0, withoutSpeed: 0, inaccurate: 0 };

function countAutoPauseFix(fix: RawFix): void {
  if (typeof fix.hacc === 'number' && fix.hacc > 30) {
    autoPauseFixStats.inaccurate++;
  } else if (
    typeof fix.speed === 'number' &&
    Number.isFinite(fix.speed) &&
    fix.speed >= 0
  ) {
    autoPauseFixStats.withSpeed++;
  } else {
    autoPauseFixStats.withoutSpeed++;
  }
}
/**
 * The newest fix's accuracy radius and time, for the GPS signal bars. Kept
 * apart from the session with its own listeners so the bars can follow every
 * fix without re-rendering the whole recording screen.
 */
export interface GpsFixQuality {
  hacc: number;
  t: number;
}
let latestFix: GpsFixQuality | null = null;
const fixListeners = new Set<() => void>();

function noteLatestFix(fixes: readonly RawFix[]): void {
  const last = fixes[fixes.length - 1];
  if (!last || last.hacc == null) return;
  latestFix = { hacc: last.hacc, t: last.t };
  fixListeners.forEach((listener) => listener());
}

function clearLatestFix(): void {
  latestFix = null;
  fixListeners.forEach((listener) => listener());
}

const subscribeFix = (listener: () => void): (() => void) => {
  fixListeners.add(listener);
  return () => fixListeners.delete(listener);
};
const getLatestFix = (): GpsFixQuality | null => latestFix;

/** The newest GPS fix's accuracy and time, or null before the first one. */
export function useLatestGpsFix(): GpsFixQuality | null {
  return useSyncExternalStore(subscribeFix, getLatestFix, getLatestFix);
}

const listeners = new Set<() => void>();
// The task callback and the screen's own writes share one session, so every
// read-modify-write runs on this chain instead of overlapping.
let queue: Promise<unknown> = Promise.resolve();

const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
};

function publish(): void {
  snapshot = { session, points: points.slice() };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = (): RecordingSnapshot => snapshot;

/** The live recording outside React, for the Lock Screen Live Activity. */
export const subscribeGpsRecording = subscribe;
export const getGpsRecordingSnapshot = getSnapshot;

/** Live recording state for the screen. */
export function useGpsRecording(): RecordingSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const getHasRecording = (): boolean => snapshot.session != null;

/**
 * Whether a recording exists (running, paused or finished but unsaved). A
 * boolean, so a screen that only reserves room for the recording bar does not
 * re-render on every location fix the way `useGpsRecording` would.
 */
export function useHasGpsRecording(): boolean {
  return useSyncExternalStore(subscribe, getHasRecording, getHasRecording);
}

async function persistSession(): Promise<void> {
  if (session) {
    await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } else {
    await AsyncStorage.removeItem(SESSION_KEY);
  }
}

async function persistChunk(index: number): Promise<void> {
  const chunk = points.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE);
  await AsyncStorage.setItem(chunkKey(index), JSON.stringify(chunk));
}

async function clearStoredPoints(): Promise<void> {
  await removeChunksAfter(-1);
}

/** Drops chunk files after `lastKept`. `-1` drops every chunk. */
async function removeChunksAfter(lastKept: number): Promise<void> {
  // Chunk count cannot come from `points.length`. A failed hydrate leaves
  // that array short of what is still on disk, and the next recording would
  // then read the leftover chunks onto its own track.
  const prefix = chunkKey(0).slice(0, -1);
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => {
    if (!key.startsWith(prefix)) return false;
    const index = Number(key.slice(prefix.length));
    return Number.isInteger(index) && index > lastKept;
  });
  if (keys.length > 0) await AsyncStorage.multiRemove(keys);
}

/**
 * Loads whatever an earlier run left on disk. Safe to call repeatedly; the
 * task callback calls it too, because a killed app can be woken by a location
 * fix before any screen has mounted.
 */
export function hydrate(): Promise<void> {
  if (!hydrated) {
    hydrated = (async () => {
      try {
        const raw = await AsyncStorage.getItem(SESSION_KEY);
        const frameworkStarted =
          (await AsyncStorage.getItem(FRAMEWORK_SESSION_KEY)) !== null;
        if (!raw) {
          // An interrupted Finish or Discard can leave the native background
          // service behind: clear it so it cannot restart with no recording.
          if (frameworkStarted) await stopFrameworkSession();
          return;
        }
        const stored = JSON.parse(raw) as RecordingSession;
        const loaded: RecordedPoint[] = [];
        for (let index = 0; ; index++) {
          const chunk = await AsyncStorage.getItem(chunkKey(index));
          if (!chunk) break;
          loaded.push(...(JSON.parse(chunk) as RecordedPoint[]));
        }
        const storedHeartRate = await AsyncStorage.getItem(HEART_RATE_KEY);
        session = stored;
        points = loaded;
        // A relaunch mid-run: the cues need their audio session back.
        if (stored.audioCues && stored.status !== 'finished') {
          beginRecordingCues();
        }
        heartRate = storedHeartRate
          ? (JSON.parse(storedHeartRate) as StoredHeartRate)
          : { samples: [], batchIds: [] };
        publish();
        // A watcher does not survive an app relaunch, unlike the OS location
        // task on the legacy path. Pick the session back up with a fresh one;
        // only the watcher, because hydrate can run in the background and a
        // started background session comes back by itself when the app is
        // next in front. Any other restored recording must not leave a native
        // framework session behind after an interrupted Finish or Discard.
        if (
          stored.status !== 'finished' &&
          !stored.indoor &&
          usesFrameworkUpdates()
        ) {
          if (stored.locationProvider !== 'framework') {
            // Play Services is gone on this launch: transfer the recording to
            // the framework provider, retire the old task and save the new
            // owner so later relaunches keep it. A recording saved before the
            // provider was stored has none and is legacy-owned too.
            try {
              if (
                await Location.hasStartedLocationUpdatesAsync(
                  GPS_RECORDING_TASK_NAME
                )
              ) {
                await Location.stopLocationUpdatesAsync(
                  GPS_RECORDING_TASK_NAME
                );
              }
            } catch (error) {
              const message =
                error instanceof Error ? error.message : String(error);
              addLog(
                `[GPS Recording] Could not stop legacy location task: ${message}`,
                'WARNING'
              );
            }
            session = { ...stored, locationProvider: 'framework' };
            // A failed save must not stop capture: the session in memory
            // already uses the framework provider, and the next save stores it.
            try {
              await persistSession();
            } catch (error) {
              const message =
                error instanceof Error ? error.message : String(error);
              addLog(
                `[GPS Recording] Could not save location provider: ${message}`,
                'WARNING'
              );
            }
            publish();
          }
          // Start the native background session from the saved notification
          // in case the app was killed before it started. In the background
          // Android can refuse the service start; the call still saves the
          // options and the service starts when the app is next in front.
          if (session.notification) {
            try {
              await startFrameworkBackgroundSession(session.notification);
            } catch (error) {
              logBackgroundSessionError(error);
            }
          }
          restartFrameworkWatch();
        } else if (frameworkStarted) {
          await stopFrameworkSession();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        addLog(
          `[GPS Recording] Could not restore session: ${message}`,
          'ERROR'
        );
      }
    })();
  }
  return hydrated;
}

/** Which producer delivered a batch of fixes. */
type FixSource =
  /** The framework watcher started for this recording. */
  | { provider: 'framework'; recordingId: string | undefined }
  /** The legacy OS location task. */
  | { provider: 'legacy' };

/**
 * Feeds a batch of fixes through the noise filter into the stored track.
 * `source` names the producer: a batch queued for a recording that has since
 * been discarded, or one from the legacy task for a recording the framework
 * provider owns, is dropped rather than stored in the wrong recording.
 */
export function ingestFixes(
  fixes: readonly RawFix[],
  source?: FixSource
): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session) return;
    if (
      source?.provider === 'framework' &&
      source.recordingId !== undefined &&
      session.id !== source.recordingId
    ) {
      return;
    }
    if (
      source?.provider === 'legacy' &&
      session.locationProvider === 'framework'
    ) {
      return;
    }
    noteLatestFix(fixes);
    const firstTouched = Math.floor(points.length / CHUNK_SIZE);
    let added = 0;
    let sessionChanged = false;
    let pointsRewritten = false;
    // The time of the fix that crossed the race finish, when one did.
    let pacerCrossedAt: number | undefined;
    for (const fix of fixes) {
      // A fix measured before the resumed segment started cannot affect the
      // route or the auto-pause detector, even when it arrives from a queued
      // ingestion job after Resume.
      if (
        usesFrameworkUpdates() &&
        session.segmentStartAt !== undefined &&
        fix.t < session.segmentStartAt
      ) {
        continue;
      }
      if (session.autoPause && isWatchingForAutoPause(session)) {
        countAutoPauseFix(fix);
        const step = stepAutoPause(
          autoPauseState,
          fix,
          session.activity,
          session.status === 'paused'
        );
        autoPauseState = step.state;
        if (step.action.type === 'pause') {
          // The pause is dated to when they stopped, which can be several
          // fixes ago. Drift accepted after that is not part of the route.
          const pauseAt = step.action.at;
          // Close any step that became due before they stopped. Doing it
          // after the pause would date the lap with the pause included.
          if (advanceIntervals(pauseAt)) sessionChanged = true;
          const retained = points.filter((point) => point.t <= pauseAt);
          if (retained.length !== points.length) {
            points = retained;
            pointsRewritten = true;
          }
          session = {
            ...session,
            status: 'paused',
            pausedAt: pauseAt,
            autoPaused: true,
            hadPause: true,
          };
          sessionChanged = true;
          addLog('[GPS Recording] Auto-paused', 'INFO');
          cueEvent(session, 'autoPaused');
        } else if (step.action.type === 'resume') {
          if (usesFrameworkUpdates() && !frameworkBackgroundSessionRunning()) {
            // A failed manual resume can leave only a foreground watcher.
            // Stay paused rather than switch back to recording without the
            // background session that keeps capture alive when locked.
            autoPauseState = INITIAL_AUTO_PAUSE_STATE;
          } else {
            session = {
              ...session,
              status: 'recording',
              pausedMs:
                session.pausedMs +
                Math.max(
                  0,
                  step.action.at - (session.pausedAt ?? step.action.at)
                ),
              pausedAt: null,
              seg: session.seg + 1,
              ...(usesFrameworkUpdates() && {
                segmentStartAt: Math.max(
                  session.segmentStartAt ?? step.action.at,
                  step.action.at
                ),
              }),
              autoPaused: false,
            };
            sessionChanged = true;
            addLog('[GPS Recording] Auto-resumed', 'INFO');
            cueEvent(session, 'resumed');
          }
        }
      }
      if (session.status !== 'recording') continue;
      const accepted = acceptFix(
        points[points.length - 1],
        fix,
        session.seg,
        session.activity
      );
      if (accepted) {
        points.push(accepted);
        added++;
        // A distance step ends at the fix that crossed it, so the step after
        // it starts from that fix's time rather than the end of the batch.
        if (
          session.intervals &&
          planHasDistanceSteps(session.intervals.plan) &&
          advanceIntervals(Math.min(accepted.t, Date.now()))
        ) {
          sessionChanged = true;
        }
        // The race time is the crossing fix's, not the batch's last fix.
        if (pacerCrossedAt === undefined && crossPacerFinish(accepted.t)) {
          pacerCrossedAt = accepted.t;
          sessionChanged = true;
        }
      }
    }
    const splitCueText = added > 0 ? cueSplit() : null;
    const pacerStep =
      added > 0 ? advancePacer(splitCueText !== null, pacerCrossedAt) : null;
    if (splitCueText || pacerStep?.changed) sessionChanged = true;
    const splitText =
      [splitCueText, pacerStep?.text].filter(Boolean).join(' ') || null;
    if (advanceIntervals(Date.now())) sessionChanged = true;
    // Spoken with the split, so a milestone or check-in due at the same fix
    // does not cut the split off.
    if (advanceCoaching(Date.now(), splitText)) sessionChanged = true;
    if (added > 0) checkPaceBand(Date.now());
    if (sessionChanged) await persistSession();
    if (added === 0 && !pointsRewritten) {
      if (sessionChanged) publish();
      return;
    }
    const lastTouched =
      points.length === 0 ? -1 : Math.floor((points.length - 1) / CHUNK_SIZE);
    if (pointsRewritten) {
      // Write the kept route before dropping the old tail. Clearing first
      // would leave a killed app with the session and no track.
      for (let index = 0; index <= lastTouched; index++) {
        await persistChunk(index);
      }
      await removeChunksAfter(lastTouched);
    } else {
      for (let index = firstTouched; index <= lastTouched; index++) {
        await persistChunk(index);
      }
    }
    publish();
  });
}

/** Auto-pause watches a running recording and one it paused itself. */
function isWatchingForAutoPause(current: RecordingSession): boolean {
  return (
    current.status === 'recording' ||
    (current.status === 'paused' && current.autoPaused === true)
  );
}

export interface RecordingPreferences {
  autoPause: boolean;
  audioCues: boolean;
  /** Minutes between spoken check-ins; 0 is off. */
  checkInMinutes: number;
  /** The pace range last chosen, in seconds per km; null before one was. An alert is per run, so only the range is kept. */
  paceBand: PaceBand | null;
  /** The heart-rate range last chosen; null before one was. */
  heartRateBand: HeartRateBand | null;
  /** Seconds counted down before Start begins recording; 0 is no countdown. */
  countdownSeconds: number;
}

/** The countdowns offered, in seconds. */
export const COUNTDOWN_CHOICES = [0, 3, 5, 10] as const;

const CHECK_IN_PREF_KEY = '@SparkyFitness/gpsRecording/checkInMinutes';
const COUNTDOWN_PREF_KEY = '@SparkyFitness/gpsRecording/countdown';
const PACE_ALERT_PREF_KEY = '@SparkyFitness/gpsRecording/paceAlert';
const HEART_RATE_ALERT_PREF_KEY = '@SparkyFitness/gpsRecording/heartRateAlert';

const PREFERENCE_KEYS = {
  autoPause: AUTO_PAUSE_PREF_KEY,
  audioCues: AUDIO_CUES_PREF_KEY,
};

/** Auto-pause is on unless turned off; voice cues are off unless turned on. */
export async function getRecordingPreferences(): Promise<RecordingPreferences> {
  try {
    const [
      autoPause,
      audioCues,
      countdown,
      paceAlertRaw,
      heartRateAlertRaw,
      checkIn,
    ] = await Promise.all([
      AsyncStorage.getItem(PREFERENCE_KEYS.autoPause),
      AsyncStorage.getItem(PREFERENCE_KEYS.audioCues),
      AsyncStorage.getItem(COUNTDOWN_PREF_KEY),
      AsyncStorage.getItem(PACE_ALERT_PREF_KEY),
      AsyncStorage.getItem(HEART_RATE_ALERT_PREF_KEY),
      AsyncStorage.getItem(CHECK_IN_PREF_KEY),
    ]);
    const seconds = Number(countdown);
    return {
      autoPause: autoPause !== 'off',
      audioCues: audioCues === 'on',
      checkInMinutes: (CHECK_IN_CHOICES as readonly number[]).includes(
        Number(checkIn)
      )
        ? Number(checkIn)
        : 0,
      paceBand: parsePaceBandPreference(paceAlertRaw),
      heartRateBand: parseHeartRateBandPreference(heartRateAlertRaw),
      countdownSeconds: (COUNTDOWN_CHOICES as readonly number[]).includes(
        seconds
      )
        ? seconds
        : 0,
    };
  } catch {
    return {
      autoPause: true,
      audioCues: false,
      checkInMinutes: 0,
      paceBand: null,
      heartRateBand: null,
      countdownSeconds: 0,
    };
  }
}

function parseHeartRateBandPreference(
  raw: string | null
): HeartRateBand | null {
  try {
    return normalizeHeartRateBand(
      raw ? (JSON.parse(raw) as Partial<HeartRateBand>) : null
    );
  } catch {
    return null;
  }
}

/** Remembers the heart-rate range last used, as the starting point for the next run's alert (on the phone or the watch). */
export async function setHeartRateBandPreference(
  band: HeartRateBand
): Promise<void> {
  try {
    await AsyncStorage.setItem(HEART_RATE_ALERT_PREF_KEY, JSON.stringify(band));
  } catch {
    // The choice just won't be remembered.
  }
  preferenceListeners.forEach((listener) => listener());
}

function parsePaceBandPreference(raw: string | null): PaceBand | null {
  try {
    return normalizePaceBand(
      raw ? (JSON.parse(raw) as Partial<PaceBand>) : null
    );
  } catch {
    return null;
  }
}

/**
 * Remembers the pace range last used (seconds per km) as the starting point for
 * the next run's alert, on the phone or the watch. The alert itself is per run.
 */
export async function setPaceBandPreference(band: PaceBand): Promise<void> {
  try {
    await AsyncStorage.setItem(PACE_ALERT_PREF_KEY, JSON.stringify(band));
  } catch {
    // The choice just won't be remembered.
  }
  preferenceListeners.forEach((listener) => listener());
}

export async function setCheckInPreference(minutes: number): Promise<void> {
  try {
    await AsyncStorage.setItem(CHECK_IN_PREF_KEY, String(minutes));
  } catch {
    // The choice just won't be remembered.
  }
  preferenceListeners.forEach((listener) => listener());
}

export async function setCountdownPreference(seconds: number): Promise<void> {
  try {
    await AsyncStorage.setItem(COUNTDOWN_PREF_KEY, String(seconds));
  } catch {
    // The choice just won't be remembered.
  }
}

const preferenceListeners = new Set<() => void>();

/** Calls `listener` after a recording preference changes (the watch hears about voice cues). */
export function onRecordingPreferenceChange(listener: () => void): () => void {
  preferenceListeners.add(listener);
  return () => preferenceListeners.delete(listener);
}

export async function setRecordingPreference(
  key: keyof typeof PREFERENCE_KEYS,
  enabled: boolean
): Promise<void> {
  try {
    await AsyncStorage.setItem(PREFERENCE_KEYS[key], enabled ? 'on' : 'off');
  } catch {
    // The choice just won't be remembered.
  }
  preferenceListeners.forEach((listener) => listener());
}

/** Speaks `event` when the session asked for voice cues. */
function cueEvent(current: RecordingSession | null, event: CueEvent): void {
  if (!current?.audioCues) return;
  speakRecordingCue(eventCue(i18n.t.bind(i18n), event));
}

/**
 * Marks a newly completed kilometer or mile as said and returns the words for
 * it, or null when there is none. The caller speaks them.
 */
function cueSplit(): string | null {
  const unit = session?.audioCues;
  if (!session || !unit) return null;
  const unitMeters = cueUnitMeters(unit);
  const cued = session.cuedSplits ?? 0;
  const splits = computeSplits(points, unitMeters).filter((s) => !s.partial);
  if (splits.length <= cued) return null;
  // Several can complete in one batch after a gap; say only the latest.
  const latest = splits[splits.length - 1];
  const totalSeconds = splits.reduce((sum, s) => sum + s.durationSeconds, 0);
  const previous = splits.length > 1 ? splits[splits.length - 2] : undefined;
  session = { ...session, cuedSplits: splits.length };
  return splitCue(i18n.t.bind(i18n), {
    completed: splits.length,
    totalSeconds,
    splitSeconds: latest.durationSeconds,
    previousSplitSeconds: previous?.durationSeconds,
    unit,
    isRide: session.activity === 'ride',
  });
}

/**
 * Follows a race against its plan: notes the race time the first time the race
 * distance is covered, and gives what to add to a split just announced.
 */
function advancePacer(
  splitDone: boolean,
  crossedAt?: number
): { changed: boolean; text: string | null } | null {
  const pacer = session?.pacer;
  const last = points[points.length - 1];
  if (!session || !pacer || !last) return null;
  const t = i18n.t.bind(i18n);
  const unit = session.audioCues;
  if (crossedAt !== undefined && pacer.doneSeconds !== undefined) {
    fireImpactHaptic();
    const reading = readRacePacer(session, recordedMeters(), crossedAt)!;
    return {
      changed: true,
      text: unit ? pacerDoneCue(t, pacer.doneSeconds, reading.status) : null,
    };
  }
  if (pacer.doneSeconds !== undefined) return null;
  if (!splitDone || !unit) return null;
  const reading = readRacePacer(session, recordedMeters(), last.t)!;
  return { changed: false, text: pacerSplitCue(t, reading.status, unit) };
}

/**
 * Notes the race time when the fix at time `at` is the first to cover the race
 * distance. True when it did.
 */
function crossPacerFinish(at: number): boolean {
  const pacer = session?.pacer;
  if (!session || !pacer || pacer.doneSeconds !== undefined) return false;
  const course = raceCourseMeters(recordedMeters(), pacer.marker);
  if (course < pacer.plan.distanceMeters) return false;
  session = {
    ...session,
    pacer: { ...pacer, doneSeconds: raceClockSeconds(session, at) },
  };
  return true;
}

/**
 * The runner is at the course marker `courseMeters` from the start. From here
 * the pacer measures from it, so GPS that reads long or short stops adding up.
 */
export function markRaceMarker(courseMeters: number): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    const pacer = session?.pacer;
    if (!session || !pacer || session.status === 'finished') return;
    if (
      pacer.doneSeconds !== undefined ||
      courseMeters <= (pacer.marker?.courseMeters ?? 0) ||
      courseMeters >= pacer.plan.distanceMeters
    ) {
      return;
    }
    const meters = recordedMeters();
    session = {
      ...session,
      pacer: { ...pacer, marker: { recordedMeters: meters, courseMeters } },
    };
    await persistSession();
    publish();
    fireImpactHaptic();
    if (session.audioCues) {
      const reading = readRacePacer(session, meters, Date.now())!;
      speakRecordingCue(pacerStateCue(i18n.t.bind(i18n), reading.status));
    }
  });
}

/** Where the pace stands against the band; not saved, a restore starts fresh. */
let paceAlertState: PaceAlertState = INITIAL_PACE_ALERT_STATE;

let heartRateAlertState: HeartRateAlertState = INITIAL_HEART_RATE_ALERT_STATE;
let heartRateAlertStep: number | null = null;

/**
 * A reading from the paired watch for the live recording. When the heart rate
 * has been outside the range for a while the phone buzzes and, with voice
 * cues on, says so. A plan step's own range beats the run's.
 */
export function noteLiveHeartRate(
  sessionId: string,
  bpm: number
): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session || session.id !== sessionId) return;
    if (session.status !== 'recording' || !(bpm > 0)) return;
    const now = Date.now();
    let band: HeartRateBand | undefined = session.heartRateBand;
    let stepIndex: number | null = null;
    if (session.intervals) {
      const position = intervalPosition(
        session.intervals.plan,
        elapsedSeconds(session, now),
        { cursor: session.intervals.cursor, meters: recordedMeters() }
      );
      if (position && !position.done) {
        stepIndex = position.index;
        if (!session.heartRateStepsOff && position.step.heartRate) {
          // A Zone 2 stretch is judged by the range loosened for settling and
          // drift, so a long steady run is not nagged for a few beats.
          band =
            position.step.effort === 'zone2'
              ? zone2LiveBand(
                  position.step.heartRate,
                  position.step.seconds - position.remaining
                )
              : position.step.heartRate;
        }
      }
    }
    if (stepIndex !== heartRateAlertStep) {
      heartRateAlertStep = stepIndex;
      heartRateAlertState = INITIAL_HEART_RATE_ALERT_STATE;
    }
    if (!band) return;
    const next = stepHeartRateAlert(heartRateAlertState, bpm, band, now);
    heartRateAlertState = next.state;
    if (!next.alert) return;
    fireImpactHaptic();
    if (session.audioCues) {
      speakRecordingCue(heartRateAlertCue(i18n.t.bind(i18n), next.alert));
    }
  });
}

/** Sets or clears the heart-rate range while a recording runs. */
export function setRecordingHeartRateBand(
  band: HeartRateBand | undefined
): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session || session.status === 'finished') return;
    const normalized = normalizeHeartRateBand(band);
    heartRateAlertState = INITIAL_HEART_RATE_ALERT_STATE;
    const {
      heartRateBand: _previous,
      heartRateStepsOff: _stepsOff,
      ...rest
    } = session;
    void _previous;
    void _stepsOff;
    // Clearing the range is the switch going off, which also mutes the ranges
    // of a plan's steps; setting one turns it back on.
    session = normalized
      ? { ...rest, heartRateBand: normalized }
      : { ...rest, heartRateStepsOff: true };
    await persistSession();
    publish();
  });
}

/** The plan step the pace alert was last judging; a new one starts it afresh. */
let paceAlertStep: number | null = null;

/**
 * Tells the runner when the pace has been outside their band for a while:
 * a buzz always, and a spoken "ease off" / "pick it up" with voice cues on.
 * Reads the pace over the last 100 m, as the live screen does.
 */
function checkPaceBand(now: number): void {
  if (!session || session.status !== 'recording') return;
  // A plan step's own target beats the run's range; a step with none keeps
  // the run's range, if there is one.
  let band: PaceBand | undefined = session.paceBand;
  let stepIndex: number | null = null;
  if (session.intervals) {
    const position = intervalPosition(
      session.intervals.plan,
      elapsedSeconds(session, now),
      { cursor: session.intervals.cursor, meters: recordedMeters() }
    );
    if (position && !position.done) {
      stepIndex = position.index;
      if (!session.paceStepsOff) band = position.step.pace ?? band;
    }
  }
  // A new step starts the wait again, so a run that was too slow in the easy
  // stretch is not told off the moment the fast one begins.
  if (stepIndex !== paceAlertStep) {
    paceAlertStep = stepIndex;
    paceAlertState = INITIAL_PACE_ALERT_STATE;
  }
  if (!band) return;
  const pace = currentPaceSecondsPerUnit(points, 1000, 100);
  const next = stepPaceAlert(paceAlertState, pace, band, now);
  paceAlertState = next.state;
  if (!next.alert) return;
  fireImpactHaptic();
  if (session.audioCues) {
    speakRecordingCue(paceAlertCue(i18n.t.bind(i18n), next.alert));
  }
}

/** Running total for `recordedMeters`, extended as fixes are appended. */
let meterCache: {
  source: RecordedPoint[];
  length: number;
  total: number;
} | null = null;

/**
 * Metres recorded so far: the length of the stored track, pauses excluded.
 * Called every second, so it extends a cached total over the new fixes and
 * only walks the whole track when the array was replaced.
 */
function recordedMeters(): number {
  let cached = meterCache;
  if (!cached || cached.source !== points || cached.length > points.length) {
    cached = { source: points, length: 0, total: 0 };
  }
  for (let i = Math.max(cached.length, 1); i < points.length; i++) {
    if (points[i].seg === points[i - 1].seg) {
      cached.total += haversineMeters(points[i - 1], points[i]);
    }
  }
  cached.length = points.length;
  meterCache = cached;
  return cached.total;
}

/**
 * Starts any interval step whose time or distance has come: speaks it,
 * buzzes, and marks a lap at the moment it began, so the saved activity is
 * cut into the work and recovery stretches. Steps passed over together (a
 * long gap in the app running) are marked but only the latest is spoken. Runs
 * on the recording clock and the recorded distance, which both stop while
 * paused. Returns whether the session changed.
 */
function advanceIntervals(now: number): boolean {
  if (!session?.intervals || session.status !== 'recording') return false;
  const { plan, cued } = session.intervals;
  const meters = recordedMeters();
  const { cursor, started } = advanceIntervalCursor(
    plan,
    session.intervals.cursor,
    elapsedSeconds(session, now),
    meters
  );
  // Once finished, the last step stays "current"; announce the end once.
  const target = cursor.index;
  if (target <= cued) {
    const toGo = cueStepToGo(cursor, meters);
    if (cursor === session.intervals.cursor && !toGo) return false;
    // A restored session from before cursors were kept catches up quietly.
    session = {
      ...session,
      intervals: {
        ...session.intervals,
        cursor,
        ...(toGo ? { toGoCued: cursor.index } : {}),
      },
    };
    return true;
  }

  const marks = [...(session.laps ?? [])];
  const clockStart = session.startedAt + session.pausedMs;
  for (const step of started) {
    if (step.index <= Math.max(cued, 0) || step.index >= plan.steps.length) {
      continue;
    }
    const at = clockStart + step.startSeconds * 1000;
    // A manual lap nearby must not swallow the step boundary. The debounce
    // lives in markLap, for double taps.
    if (at <= now && !marks.includes(at)) {
      marks.push(at);
    }
  }
  session = {
    ...session,
    laps: marks.sort((a, b) => a - b),
    intervals: { ...session.intervals, plan, cued: target, cursor },
  };
  fireImpactHaptic();
  if (session.audioCues) {
    const position = intervalPosition(plan, elapsedSeconds(session, now), {
      cursor,
      meters,
    });
    if (position) {
      const t = i18n.t.bind(i18n);
      const stepText = position.done
        ? intervalsDoneCue(t)
        : intervalCue(t, { step: position.step, style: plan.style });
      // The first step of a program workout is introduced with its place in the
      // program, in the same breath: a second cue would cut the first off.
      const intro = cued < 0 ? (programCues(session)?.start ?? null) : null;
      speakRecordingCue(intro ? `${intro} ${stepText}` : stepText);
    }
  }
  return true;
}

/**
 * Says "100 meters to go" once per distance step, when voice cues are on and
 * the step is long enough for it not to crowd the start. Returns whether it
 * was said, so the caller stores that.
 */
function cueStepToGo(cursor: IntervalCursor, meters: number): boolean {
  const intervals = session?.intervals;
  if (!session?.audioCues || !intervals) return false;
  if (intervals.toGoCued === cursor.index) return false;
  const step = intervals.plan.steps[cursor.index];
  if (!step?.meters || step.meters < STEP_TO_GO_MIN_METERS) return false;
  const left = cursor.startMeters + step.meters - meters;
  if (left > stepToGoMeters(step.unit) || left <= 0) return false;
  speakRecordingCue(intervalToGoCue(i18n.t.bind(i18n), step.unit));
  return true;
}

/**
 * Speaks the next coaching cue that is due: "three, two, one" and a
 * ten-second warning around a step end, halfway and the last minute of a plan
 * workout, a 5K / 10K / half / marathon milestone, and the periodic check-in.
 * At most one coaching cue is spoken a tick; the rest are marked said. A split
 * announced at the same fix (`splitText`) is spoken first, in the same breath,
 * because a second utterance would cut it off.
 */
function advanceCoaching(
  now: number,
  splitText: string | null = null
): boolean {
  if (!session) return false;
  const speakSplit = () => {
    if (splitText) speakRecordingCue(splitText);
  };
  const unit = session.audioCues;
  if (!unit) return false;
  if (session.status !== 'recording') {
    // Paused by the same batch of fixes: the split was still completed.
    speakSplit();
    return false;
  }
  const checkInMinutes = session.checkInMinutes ?? 0;
  const plan = session.intervals?.plan ?? null;
  const outdoors = !session.indoor;
  if (!plan && checkInMinutes <= 0 && !outdoors) {
    speakSplit();
    return false;
  }
  const elapsed = elapsedSeconds(session, now);
  const state = { ...INITIAL_COACHING_STATE, ...session.coaching };
  // Only worth working out while a milestone is still ahead.
  const distance =
    outdoors && state.milestones < RACE_MILESTONES_METERS.length
      ? summarizeRecording(points).distanceMeters
      : null;
  const { cues, state: nextState } = nextCoachingCues({
    elapsedSeconds: elapsed,
    plan,
    checkInMinutes,
    distanceMeters: distance,
    progress: session.intervals
      ? { cursor: session.intervals.cursor, meters: recordedMeters() }
      : undefined,
    state,
  });
  if (cues.length === 0) {
    speakSplit();
    return false;
  }
  session = { ...session, coaching: nextState };
  const t = i18n.t.bind(i18n);
  const cue = cues[0];
  let text: string | null = null;
  if (cue.kind === 'stepCountdown') {
    text = stepCountdownCue(t);
  } else if (cue.kind === 'stepWarning' && plan) {
    text = stepWarningCue(t, { next: cue.next, style: plan.style });
  } else if (cue.kind === 'lastMinute') {
    text = lastMinuteCue(t);
  } else if (cue.kind === 'milestone') {
    text = milestoneCue(t, cue.meters);
  } else if (cue.kind === 'halfway') {
    text = halfwayCue(t);
  } else if (cue.kind === 'checkIn') {
    const checkInDistance = outdoors
      ? summarizeRecording(points).distanceMeters
      : null;
    text = checkInCue(t, {
      totalSeconds: elapsed,
      distanceMeters: checkInDistance,
      secondsPerUnit:
        checkInDistance === null
          ? null
          : paceSecondsPerUnit(checkInDistance, elapsed, cueUnitMeters(unit)),
      unit,
      isRide: session.activity === 'ride',
    });
  }
  // A countdown is for this second only: it must not wait behind a split.
  const parts = cue.kind === 'stepCountdown' ? [text] : [splitText, text];
  const spoken = parts.filter((part): part is string => !!part).join(' ');
  if (spoken) speakRecordingCue(spoken);
  return true;
}

/** What a program workout adds to the coach, or null for any other recording. */
function programCues(current: RecordingSession) {
  if (!current.program || !current.intervals) return null;
  return programSpokenCues(
    i18n.t.bind(i18n),
    current.program,
    current.intervals.plan
  );
}

/**
 * Re-checks the interval clock. The screen calls it every second while open;
 * in the background the location task does it with each fix.
 */
export function tickIntervals(): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session?.intervals && !session?.checkInMinutes) return;
    const now = Date.now();
    const stepped = advanceIntervals(now);
    const coached = advanceCoaching(now);
    if (stepped || coached) {
      await persistSession();
      publish();
    }
  });
}

function toRawFix(location: Location.LocationObject): RawFix {
  const { coords } = location;
  return {
    t: location.timestamp,
    lat: coords.latitude,
    lon: coords.longitude,
    alt: coords.altitude,
    hacc: coords.accuracy,
    vacc: coords.altitudeAccuracy,
    speed: coords.speed,
    course: coords.heading,
  };
}

function positionToRawFix(position: LocationNext.Position): RawFix {
  return {
    t: position.timestamp,
    lat: position.coordinates.latitude,
    lon: position.coordinates.longitude,
    alt: position.altitude,
    hacc: position.horizontalAccuracy,
    vacc: position.verticalAccuracy,
    speed: position.speed,
    course: position.heading,
  };
}

function disposeFrameworkWatch(): void {
  const watch = frameworkWatch;
  frameworkWatch = null;
  if (!watch) return;
  try {
    watch.dispose();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[GPS Recording] Could not stop location watcher: ${message}`,
      'WARNING'
    );
  }
}

async function stopFrameworkSession(): Promise<void> {
  try {
    await LocationNext.Location.stopBackgroundSession();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[GPS Recording] Could not stop location updates: ${message}`,
      'WARNING'
    );
    return;
  }
  try {
    // The native stop clears the persisted options; no reconciliation is
    // needed after this succeeds.
    await AsyncStorage.removeItem(FRAMEWORK_SESSION_KEY);
  } catch {
    // Keep the marker so the next hydrate tries to stop the session again.
  }
}

function watchFrameworkLocation(): void {
  // A watcher serves one recording: its fixes still queued after a Discard
  // must not reach a recording started after it.
  const recordingId = session?.id;
  frameworkWatch = LocationNext.Location.watchPosition({
    profile: LocationNext.LocationProfile.FITNESS,
    onPosition: (position) => {
      // ingestFixes is already serialized through the module's queue.
      void ingestFixes([positionToRawFix(position)], {
        provider: 'framework',
        recordingId,
      }).catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        addLog(
          `[GPS Recording] Could not store location fix: ${message}`,
          'ERROR'
        );
      });
    },
    onError: (error) => {
      addLog(
        `[GPS Recording] Location watch error: ${error.code} ${error.message}`,
        'ERROR'
      );
    },
  });
}

/**
 * Whether the recording's updates use Android's framework provider. A
 * recording started on it keeps it after a relaunch, even if Play Services
 * becomes available; otherwise the phone's choice applies.
 */
function usesFrameworkUpdates(): boolean {
  return session?.locationProvider === 'framework' || usesFrameworkLocation();
}

/** Whether the native framework background session can deliver in the background. */
function frameworkBackgroundSessionRunning(): boolean {
  try {
    return LocationNext.Location.getBackgroundSessionStatus().unthrottled;
  } catch {
    return false;
  }
}

/**
 * Starts the framework background session with its notification. The marker
 * is written first so a process kill during the start is reconciled on the
 * next hydrate.
 */
async function startFrameworkBackgroundSession(notification: {
  title: string;
  body: string;
}): Promise<void> {
  await AsyncStorage.setItem(FRAMEWORK_SESSION_KEY, '1');
  await LocationNext.Location.ensureBackgroundSessionStarted({
    notificationTitle: notification.title,
    notificationBody: notification.body,
    stopOnTaskRemoved: false,
  });
}

function logBackgroundSessionError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  addLog(
    `[GPS Recording] Could not start background session: ${message}`,
    'WARNING'
  );
}

/**
 * Recreates the framework watcher for a live outdoor recording when it is
 * missing: after a relaunch (hydrate), or when the app comes back to the front
 * after the watcher could not start (for example location services were off).
 * The native module persists the background session options and starts the
 * service again when the app returns to the foreground.
 */
function restartFrameworkWatch(): void {
  if (frameworkWatch !== null) return;
  if (
    !session ||
    session.status === 'finished' ||
    session.indoor ||
    !usesFrameworkUpdates()
  ) {
    return;
  }
  try {
    watchFrameworkLocation();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[GPS Recording] Could not restart location watcher: ${message}`,
      'WARNING'
    );
  }
}

// A watcher restart can fail while location services are off, and a
// background-session start can fail while the app is in the background. Try
// both again when the app comes back to the front, without waiting for a pause
// and resume; the background start runs in the queue so it cannot race a
// finish or discard.
AppState.addEventListener('change', (state) => {
  if (state !== 'active') return;
  restartFrameworkWatch();
  void enqueue(async () => {
    if (
      !session ||
      session.status === 'finished' ||
      session.indoor ||
      !usesFrameworkUpdates() ||
      frameworkBackgroundSessionRunning() ||
      !session.notification
    ) {
      return;
    }
    try {
      await startFrameworkBackgroundSession(session.notification);
    } catch (error) {
      logBackgroundSessionError(error);
    }
  });
});

interface LocationTaskBody {
  locations?: Location.LocationObject[];
}

// Defined at module scope: the OS can start the app just to deliver a fix, and
// the task has to exist before React does.
TaskManager.defineTask(GPS_RECORDING_TASK_NAME, async ({ data, error }) => {
  if (error) {
    addLog(`[GPS Recording] Location task error: ${error.message}`, 'ERROR');
    return;
  }
  const locations = (data as LocationTaskBody | undefined)?.locations;
  if (!locations || locations.length === 0) return;
  await ingestFixes(locations.map(toRawFix), { provider: 'legacy' });
});

export interface StartRecordingOptions {
  activity: RecordingActivity;
  /** Pause automatically while the person is standing still. */
  autoPause?: boolean;
  /** Speak split times and pauses, in this unit. */
  audioCues?: CueUnit;
  /** Timed steps to follow (run/walk, speed repeats). */
  intervals?: IntervalPlan;
  /** Minutes between spoken check-ins (needs voice cues); 0 or absent for none. */
  checkInMinutes?: number;
  /** A pace band to stay inside, with an alert when outside it. */
  paceBand?: PaceBand;
  /** A race to follow to its goal time; outdoors only, as it needs distance. */
  pacer?: { plan: RacePacePlan; raceName: string };
  /**
   * A heart-rate range to stay inside: the phone buzzes, and speaks when
   * voice cues are on, once a paired watch's reading has been outside it for
   * a while. Without a watch there is no reading and so no alert.
   */
  heartRateBand?: HeartRateBand;
  /** Record without GPS: no permission is asked and no location task runs. */
  indoor?: boolean;
  /** The program workout the plan came from, if any. */
  program?: { id: string; index: number };
  /** The fitness test being run (5K, 30-minute run or Cooper), outdoors or on a treadmill. */
  fitnessTest?: FitnessTestType;
  /** Text for the Android foreground-service notification. */
  notification: { title: string; body: string };
}

async function startUpdates(
  notification: StartRecordingOptions['notification'],
  autoPause: boolean
): Promise<void> {
  if (usesFrameworkUpdates()) {
    try {
      await startFrameworkBackgroundSession(notification);
    } catch (error) {
      // A foreground retry can have created a watcher while the native start
      // was pending. Dispose it and clear the persisted options so nothing
      // keeps collecting without a recording, and a failed start cannot leave
      // options that restart a ghost foreground service.
      disposeFrameworkWatch();
      await stopFrameworkSession();
      throw error;
    }
    disposeFrameworkWatch();
    try {
      watchFrameworkLocation();
    } catch (error) {
      await stopFrameworkSession();
      throw error;
    }
    // No distance filter to change on this path: acceptFix already drops
    // standing-still jitter.
    return;
  }
  await Location.startLocationUpdatesAsync(GPS_RECORDING_TASK_NAME, {
    accuracy: Location.Accuracy.BestForNavigation,
    // A distance filter makes iOS stop delivering fixes once the person stands
    // still. Auto-pause only advances as fixes arrive, so it needs that filter
    // off or it never sees the 6 to 10 s of stillness it waits for. With
    // auto-pause off the 2 m filter stays, and `acceptFix` still keeps
    // standing-still jitter out of the track.
    distanceInterval: autoPause ? 0 : 2,
    timeInterval: 2000,
    activityType: Location.ActivityType.Fitness,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: notification.title,
      notificationBody: notification.body,
      killServiceOnDestroy: false,
    },
  });
}

async function stopUpdates(): Promise<void> {
  disposeFrameworkWatch();
  // Stop the framework background session on every Android stop. The provider
  // chosen after a relaunch can differ from the one that started the
  // recording, and the native stop also clears the persisted session options.
  // iOS has no background session to stop.
  if (isAndroidPlatform()) {
    await stopFrameworkSession();
  }
  try {
    if (
      await Location.hasStartedLocationUpdatesAsync(GPS_RECORDING_TASK_NAME)
    ) {
      await Location.stopLocationUpdatesAsync(GPS_RECORDING_TASK_NAME);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `[GPS Recording] Could not stop location updates: ${message}`,
      'WARNING'
    );
  }
}

/** Asks for location access and starts a new recording. */
export function startRecording(options: StartRecordingOptions): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (session) throw new Error('A recording is already in progress.');
    const indoor = options.indoor === true;
    if (!indoor) {
      if (!(await Location.hasServicesEnabledAsync())) {
        throw new RecordingPermissionError(
          'services-disabled',
          'Location services are turned off.'
        );
      }
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        throw new RecordingPermissionError(
          'denied',
          'Location permission was not granted.'
        );
      }
    }
    // Whatever an earlier discard could not clear must not join this track.
    // Done before the session exists, so a failure here leaves nothing behind
    // and the next Start can simply try again.
    await clearStoredPoints();
    await AsyncStorage.removeItem(HEART_RATE_KEY);
    const now = Date.now();
    // A new recording starts the alerts afresh: the state (and its epoch-ms
    // waits) belongs to the run that ended, not this one.
    paceAlertState = INITIAL_PACE_ALERT_STATE;
    paceAlertStep = null;
    heartRateAlertState = INITIAL_HEART_RATE_ALERT_STATE;
    heartRateAlertStep = null;
    // Android cannot ask later how many steps fell inside this session, so
    // the counter is read now and stored. iOS returns null here and queries
    // the window at the end. A ride has no step estimate. Failure leaves the
    // distance field empty; it must not stop the recording.
    const stepCounterAtStart = isStepActivity(options.activity)
      ? await captureStepCounterBaseline(indoor)
      : null;
    // Distance steps follow GPS distance, which an indoor session has none
    // of. The Record screen does not offer them indoors.
    const intervals =
      options.intervals &&
      isValidIntervalPlan(options.intervals) &&
      !(indoor && planHasDistanceSteps(options.intervals))
        ? options.intervals
        : undefined;
    session = {
      id: `rec-${now}`,
      entryClientId: newUuid(),
      activity: options.activity,
      status: 'recording',
      startedAt: now,
      finishedAt: null,
      pausedAt: null,
      pausedMs: 0,
      seg: 0,
      autoPause: options.autoPause === true,
      autoPaused: false,
      audioCues: options.audioCues,
      cuedSplits: 0,
      ...((options.checkInMinutes ?? 0) > 0
        ? { checkInMinutes: options.checkInMinutes }
        : {}),
      ...(intervals
        ? {
            intervals: {
              plan: intervals,
              cued: -1,
              cursor: INITIAL_INTERVAL_CURSOR,
            },
          }
        : {}),
      ...(normalizePaceBand(options.paceBand)
        ? { paceBand: normalizePaceBand(options.paceBand)! }
        : {}),
      ...(normalizeHeartRateBand(options.heartRateBand)
        ? { heartRateBand: normalizeHeartRateBand(options.heartRateBand)! }
        : {}),
      ...(options.pacer && !indoor ? { pacer: options.pacer } : {}),
      ...(options.program && intervals ? { program: options.program } : {}),
      ...(options.fitnessTest ? { fitnessTest: options.fitnessTest } : {}),
      savedEntryId: null,
      ...(!indoor && {
        locationProvider: usesFrameworkLocation()
          ? ('framework' as const)
          : ('legacy' as const),
        notification: {
          title: options.notification.title,
          body: options.notification.body,
        },
      }),
      ...(indoor && { indoor: true }),
      ...(stepCounterAtStart != null && { stepCounterAtStart }),
    };
    autoPauseState = INITIAL_AUTO_PAUSE_STATE;
    autoPauseFixStats = { withSpeed: 0, withoutSpeed: 0, inaccurate: 0 };
    latestFix = null;
    clearLatestFix();
    points = [];
    heartRate = { samples: [], batchIds: [] };
    await persistSession();
    if (!indoor) {
      try {
        await startUpdates(options.notification, options.autoPause === true);
      } catch (error) {
        // Clear the session before any await so a foreground retry cannot
        // create another watcher for a start that has already failed.
        session = null;
        disposeFrameworkWatch();
        await persistSession();
        throw error;
      }
    }
    await persistSession();
    publish();
    if (options.audioCues) {
      beginRecordingCues();
      // With a plan, the first step's cue is the start; saying both would cut
      // one off.
      if (!session.intervals) cueEvent(session, 'started');
    }
    if (session.intervals && advanceIntervals(Date.now())) {
      await persistSession();
      publish();
    }
    addLog(
      `[GPS Recording] Started ${indoor ? 'indoor ' : ''}${options.activity} recording`,
      'INFO'
    );
  });
}

/** Whether the location task or watcher is currently running. */
async function updatesRunning(): Promise<boolean> {
  if (usesFrameworkUpdates()) {
    if (!frameworkWatch) return false;
    try {
      const status = frameworkWatch.status();
      // A foreground retry can leave a watcher running without the background
      // session (after a failed resume stopped it). Treat that as not running
      // so Resume starts the session again before the screen locks.
      return (
        status.isStarted &&
        status.isHandleAlive &&
        frameworkBackgroundSessionRunning()
      );
    } catch {
      return false;
    }
  }
  try {
    return await Location.hasStartedLocationUpdatesAsync(
      GPS_RECORDING_TASK_NAME
    );
  } catch {
    return false;
  }
}

/**
 * Pausing only flips the session status; the location task keeps running and
 * `ingestFixes` drops its fixes until the person resumes. Stopping the task
 * here would make resume start it again, and that cannot be done from the
 * background: iOS ignores a while-using location start made out of sight, and
 * Android 12+ refuses to start a foreground service. A resume sent from the
 * watch with the phone locked would then either throw or leave a recording
 * that never receives a fix.
 */
export function pauseRecording(): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session || session.status !== 'recording') return;
    const now = Date.now();
    // Mark steps that already came due, while pausedMs still excludes this pause.
    advanceIntervals(now);
    session = {
      ...session,
      status: 'paused',
      pausedAt: now,
      autoPaused: false,
      hadPause: true,
    };
    autoPauseState = INITIAL_AUTO_PAUSE_STATE;
    await persistSession();
    publish();
    cueEvent(session, 'paused');
  });
}

export function resumeRecording(
  notification: StartRecordingOptions['notification']
): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session || session.status !== 'paused') return;
    const paused = session;
    const now = Date.now();
    session = {
      ...paused,
      status: 'recording',
      pausedMs: paused.pausedMs + (now - (paused.pausedAt ?? now)),
      pausedAt: null,
      seg: paused.seg + 1,
      ...(usesFrameworkUpdates() && { segmentStartAt: now }),
      autoPaused: false,
    };
    autoPauseState = INITIAL_AUTO_PAUSE_STATE;
    // A foreground retry after a failed resume can leave a watcher without
    // the background session. Stop it before awaiting the native start so a
    // fix measured during the pause cannot arrive in the resumed segment.
    if (
      !paused.indoor &&
      usesFrameworkUpdates() &&
      frameworkWatch !== null &&
      !frameworkBackgroundSessionRunning()
    ) {
      disposeFrameworkWatch();
    }
    await persistSession();
    try {
      // The task normally survived the pause. It only needs starting again
      // when the OS or a relaunch dropped it in the meantime.
      // An indoor session never had a task to restart.
      if (!paused.indoor && !(await updatesRunning())) {
        await startUpdates(notification, paused.autoPause === true);
      }
    } catch (error) {
      // Stay paused so the person can try again, and make sure no
      // half-started task is left running.
      session = paused;
      await persistSession();
      await stopUpdates();
      throw error;
    }
    publish();
    cueEvent(session, 'resumed');
  });
}

/**
 * Turns auto-pause on or off while a recording runs. The detector starts over,
 * so turning it back on never acts on stillness from before. Turning it off
 * while it holds the session paused resumes the session, since nothing else
 * would. An indoor session has no fixes to judge by and stays off.
 *
 * The running location task is started again with the distance filter that
 * goes with the new setting: with the 2 m filter left on, a person standing
 * still gets no fixes and auto-pause would never trigger. On Android phones
 * without Google Play Services the position watcher has no distance filter to
 * change, so it keeps running as it is. This is only called from the Record
 * screen, so the app is in the foreground and may do that.
 */
export async function setRecordingAutoPause(
  enabled: boolean,
  notification: StartRecordingOptions['notification']
): Promise<void> {
  const heldByIt = await enqueue(async () => {
    await hydrate();
    if (!session || session.status === 'finished') return false;
    if (enabled && (session.indoor || session.pacer)) return false;
    if ((session.autoPause === true) === enabled) return false;
    const held = !enabled && session.status === 'paused' && session.autoPaused;
    session = { ...session, autoPause: enabled };
    autoPauseState = INITIAL_AUTO_PAUSE_STATE;
    await persistSession();
    publish();
    if (
      !session.indoor &&
      !usesFrameworkUpdates() &&
      (await updatesRunning())
    ) {
      try {
        await startUpdates(notification, enabled);
      } catch (error) {
        // The setting still holds; auto-pause only misses a stop that
        // brings no fixes until the task is next started.
        const message = error instanceof Error ? error.message : String(error);
        addLog(
          `[GPS Recording] Could not change the distance filter: ${message}`,
          'WARNING'
        );
      }
    }
    return held === true;
  });
  if (heldByIt) await resumeRecording(notification);
}

/**
 * Turns voice cues on (in `unit`) or off while a recording runs. Turning them
 * on counts the splits already completed as said, so none is announced late.
 */
export function setRecordingAudioCues(
  unit: CueUnit | undefined
): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session || session.status === 'finished') return;
    if (session.audioCues === unit) return;
    const wasOn = session.audioCues != null;
    session = {
      ...session,
      audioCues: unit,
      cuedSplits: unit
        ? computeSplits(points, cueUnitMeters(unit)).filter((s) => !s.partial)
            .length
        : session.cuedSplits,
    };
    await persistSession();
    publish();
    if (unit && !wasOn) beginRecordingCues();
    if (!unit && wasOn) stopRecordingCues();
  });
}

/** Changes the spoken check-in interval while a recording runs; 0 turns it off. */
export function setRecordingCheckIn(minutes: number): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session || session.status === 'finished') return;
    const valid = (CHECK_IN_CHOICES as readonly number[]).includes(minutes)
      ? minutes
      : 0;
    if ((session.checkInMinutes ?? 0) === valid) return;
    const { checkInMinutes: _previous, ...rest } = session;
    void _previous;
    // Count what has already passed as said, so the first check-in is the next
    // whole interval and not one for the minutes already run.
    const elapsed = elapsedSeconds(session, Date.now());
    session = {
      ...rest,
      ...(valid > 0 ? { checkInMinutes: valid } : {}),
      coaching: {
        ...(session.coaching ?? INITIAL_COACHING_STATE),
        checkIns: valid > 0 ? Math.floor(elapsed / (valid * 60)) : 0,
      },
    };
    await persistSession();
    publish();
  });
}

/** Sets or clears the pace band while a recording runs. */
export function setRecordingPaceBand(
  band: PaceBand | undefined
): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session || session.status === 'finished') return;
    const normalized = normalizePaceBand(band);
    paceAlertState = INITIAL_PACE_ALERT_STATE;
    const { paceBand: _previous, paceStepsOff: _stepsOff, ...rest } = session;
    void _previous;
    void _stepsOff;
    session = normalized
      ? { ...rest, paceBand: normalized }
      : { ...rest, paceStepsOff: true };
    await persistSession();
    publish();
  });
}

/** Presses closer together than this are one press (a double tap). */
const MIN_LAP_GAP_MS = 3000;

/**
 * Marks a lap at this moment. Only while recording: a lap pressed during a
 * pause has no distance to measure. Returns the new lap number, or null when
 * the press was ignored.
 */
export function markLap(pressedAt?: number): Promise<number | null> {
  return enqueue(async () => {
    await hydrate();
    if (!session || session.status !== 'recording') return null;
    const now = Date.now();
    // A press made on the watch can arrive late over the queued transport, so
    // it carries when it was pressed. Anything in the future or before the
    // recording began is a bad clock, and counts as now.
    const at =
      pressedAt !== undefined &&
      Number.isFinite(pressedAt) &&
      pressedAt >= session.startedAt &&
      pressedAt <= now + 5000
        ? Math.min(pressedAt, now)
        : now;
    const laps = session.laps ?? [];
    // Also drops a re-delivered copy of a press already taken.
    if (laps.some((mark) => Math.abs(mark - at) < MIN_LAP_GAP_MS)) {
      return null;
    }
    const marks = [...laps, at].sort((a, b) => a - b);
    session = { ...session, laps: marks };
    await persistSession();
    publish();
    if (session.audioCues) {
      const unit = session.audioCues;
      const marked = computeLaps(points, session.laps ?? []);
      const lastPointT = points[points.length - 1]?.t;
      // A mark after the newest fix is not a boundary of its own. Only the
      // first such mark owns the partial lap; a later one has nothing new,
      // and an earlier mark out of order must not steal it. A later press can
      // arrive first and already have announced that same trailing lap.
      const partialAlreadyCued =
        lastPointT !== undefined &&
        session.cuedPartialLapMark !== undefined &&
        session.cuedPartialLapMark >= lastPointT;
      const firstUnrepresentedMark =
        lastPointT === undefined
          ? undefined
          : marks.find((mark) => mark >= lastPointT);
      const lap =
        marked.find((item) => item.endT === at) ??
        (!partialAlreadyCued && firstUnrepresentedMark === at
          ? marked.find((item) => item.partial)
          : undefined);
      if (lap) {
        if (lap.partial) {
          session = { ...session, cuedPartialLapMark: at };
          await persistSession();
          publish();
        }
        speakRecordingCue(
          lapCue(i18n.t.bind(i18n), {
            number: lap.index,
            distanceMeters: lap.distanceMeters,
            seconds: lap.durationSeconds,
            unit,
          })
        );
      }
    }
    return marks.length;
  });
}

/** Stops collecting. The track stays on disk until it is saved or discarded. */
export function finishRecording(): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session || session.status === 'finished') return;
    const now = Date.now();
    // A paused finish ends the clock at `pausedAt`, so the final pause is
    // already excluded: adding it to `pausedMs` would remove it twice.
    // `hadPause` still has to remember it. A stride learned from GPS would
    // otherwise treat steps that never happened during the pause as movement.
    const hadPause =
      session.hadPause === true ||
      session.status === 'paused' ||
      session.pausedMs > 0;
    const pausedMs = session.pausedMs;
    session = {
      ...session,
      status: 'finished',
      finishedAt: session.status === 'paused' ? (session.pausedAt ?? now) : now,
      pausedAt: null,
      autoPaused: false,
      pausedMs,
      ...(hadPause && { hadPause: true }),
    };
    await persistSession();
    await stopUpdates();
    publish();
    if (session.autoPause) {
      const stats = autoPauseFixStats;
      addLog(
        `[GPS Recording] Auto-pause looked at ${stats.withSpeed} fixes with a speed, ${stats.withoutSpeed} without one and ${stats.inaccurate} too inaccurate`,
        'INFO'
      );
    }
    autoPauseFixStats = { withSpeed: 0, withoutSpeed: 0, inaccurate: 0 };
    clearLatestFix();
    // An indoor session has no GPS distance yet. Stop the cue session without
    // announcing zero before the person enters what the machine showed.
    const programDone =
      session.audioCues && planCompleted(session)
        ? (programCues(session)?.done ?? null)
        : null;
    if (session.audioCues && session.indoor) {
      if (programDone) speakRecordingCue(programDone, endRecordingCues);
      else endRecordingCues();
    } else if (session.audioCues) {
      const summary = summarizeRecording(points);
      const finished = finishCue(i18n.t.bind(i18n), {
        distanceMeters: summary.distanceMeters,
        totalSeconds: elapsedSeconds(session),
        unit: session.audioCues,
      });
      speakRecordingCue(
        programDone ? `${finished} ${programDone}` : finished,
        endRecordingCues
      );
    }
  });
}

/**
 * Adds a batch of watch heart-rate readings to the recording. Ignored when the
 * batch belongs to a different recording or was already taken. Still accepted
 * after Finish: the watch's last batch is often queued and lands late.
 */
export function addHeartRateSamples(
  sessionId: string,
  batchId: string,
  readings: readonly RecordedHeartRate[]
): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    if (!session || session.id !== sessionId) return;
    if (batchId && heartRate.batchIds.includes(batchId)) return;
    const valid = readings.filter(
      (reading) =>
        Number.isFinite(reading.t) && reading.bpm > 0 && reading.bpm < 300
    );
    if (valid.length === 0) return;
    heartRate = {
      samples: [...heartRate.samples, ...valid].sort((a, b) => a.t - b.t),
      batchIds: batchId
        ? [...heartRate.batchIds, batchId].slice(-MAX_BATCH_IDS)
        : heartRate.batchIds,
    };
    await AsyncStorage.setItem(HEART_RATE_KEY, JSON.stringify(heartRate));
  });
}

/** Heart-rate readings collected so far, oldest first. */
export async function getHeartRateSamples(): Promise<RecordedHeartRate[]> {
  await queue.catch(() => undefined);
  await hydrate();
  return heartRate.samples.slice();
}

/** Remembers Apple's zone group until the saved entry can store it. */
export function noteAppleWorkoutZones(
  sessionId: string,
  zones: AppleWorkoutZoneDuration[]
): void {
  appleZonesForSession = { sessionId, zones };
}

/** The diary entry id for this recording, once Finish has created it. */
export function savedRecordingEntryId(sessionId: string): string | null {
  if (session?.id === sessionId && session.savedEntryId)
    return session.savedEntryId;
  return savedEntriesBySession.get(sessionId) ?? null;
}

/** Drops the remembered entry id once a late callback has used it. */
export function clearSavedRecordingEntryId(sessionId: string): void {
  savedEntriesBySession.delete(sessionId);
}

/**
 * Zones noted for this recording. Left in place so a late message and the
 * save can both see them; `clearAppleWorkoutZones` drops them after a post.
 */
export function peekAppleWorkoutZones(
  sessionId: string
): AppleWorkoutZoneDuration[] | null {
  return appleZonesForSession?.sessionId === sessionId
    ? appleZonesForSession.zones
    : null;
}

export function clearAppleWorkoutZones(sessionId: string): void {
  if (appleZonesForSession?.sessionId === sessionId)
    appleZonesForSession = null;
}

/**
 * Records that the diary entry exists, so a retried save only re-sends the
 * track, along with the form metrics saved on it.
 */
export function markRecordingSaved(
  sessionId: string,
  entryId: string,
  form: FormMetrics | null = null
): Promise<void> {
  return enqueue(async () => {
    // Kept outside the session, which is cleared right after the save, so
    // Apple zones that arrive late can still find the diary entry.
    savedEntriesBySession.delete(sessionId);
    savedEntriesBySession.set(sessionId, entryId);
    if (savedEntriesBySession.size > MAX_SAVED_ENTRY_IDS) {
      const oldest = savedEntriesBySession.keys().next().value;
      if (oldest !== undefined) savedEntriesBySession.delete(oldest);
    }
    // Only on the recording the save started from: once it was discarded and
    // another one started, the entry must not become the new one's.
    if (session?.id !== sessionId) return;
    session = {
      ...session,
      savedEntryId: entryId,
      savedForm: form,
      saveComplete: false,
    };
    await persistSession();
    publish();
  });
}

/**
 * Records that the save finished, so a Discard of a session that is somehow
 * still around afterwards clears the phone and leaves the diary entry alone.
 */
export function markRecordingSaveComplete(sessionId: string): Promise<void> {
  return enqueue(async () => {
    if (session?.id !== sessionId) return;
    session = { ...session, saveComplete: true };
    await persistSession();
    publish();
  });
}

/** Whether the person discarded this recording rather than saving it. */
export function wasRecordingDiscarded(sessionId: string): boolean {
  return discardedSessionIds.has(sessionId);
}

/**
 * Deletes the diary entry a failed save already created. A 404 means it is
 * gone already, which is what a discard wants.
 */
async function deleteHalfSavedEntry(
  entryId: string,
  startedAt: number
): Promise<void> {
  try {
    await deleteExerciseEntry(entryId);
  } catch (error) {
    if (!(error instanceof ApiError && error.statusCode === 404)) throw error;
  }
  invalidateExerciseCache(queryClient, toLocalDateString(new Date(startedAt)));
}

/**
 * Marks a save of the given recording as running, so a Discard of the same
 * recording (from the recording bar, which stays live while the Record screen
 * saves) is refused until `endRecordingSave` instead of deleting an entry the
 * save is still finishing.
 */
export function beginRecordingSave(sessionId: string): void {
  if (discardingSessionId === sessionId) {
    throw new RecordingDiscardInProgressError();
  }
  savingSessionId = sessionId;
}

export function endRecordingSave(sessionId: string): void {
  if (savingSessionId === sessionId) savingSessionId = null;
}

/**
 * Drops the session and every stored point.
 *
 * `discarded` is the person throwing the recording away. A save that created
 * the diary entry and then failed (the route upload, say) leaves that entry
 * behind, so it is deleted first; if that fails the recording is kept and the
 * error thrown, so the discard can be retried. Only an entry whose save is
 * known to be unfinished (`saveComplete === false`) is deleted; one saved in
 * full is kept, and the watch is then told the recording was saved, not
 * discarded, so it keeps its Apple Health workout too. Clearing the store
 * after a successful save leaves `discarded` off.
 */
export function discardRecording({
  discarded = false,
}: { discarded?: boolean } = {}): Promise<void> {
  return enqueue(async () => {
    await hydrate();
    // An entry saved in full (or by a build from before `saveComplete`) stays
    // in the diary: the person is only clearing a leftover from the phone,
    // and the watch is told it was saved.
    const keepsSavedEntry =
      session?.savedEntryId != null && session.saveComplete !== false;
    if (discarded && session && savingSessionId === session.id) {
      throw new RecordingSaveInProgressError();
    }
    if (discarded && session) discardingSessionId = session.id;
    try {
      let discardedId: string | null = null;
      if (discarded && session && !keepsSavedEntry) {
        if (session.savedEntryId) {
          await deleteHalfSavedEntry(session.savedEntryId, session.startedAt);
          // The entry is gone. Published at once, because the screen saves from
          // the published session: if clearing the phone below fails, a retried
          // Save must create a new entry rather than re-send to the deleted id.
          session = { ...session, savedEntryId: null, savedForm: null };
          try {
            await persistSession();
          } finally {
            publish();
          }
        }
        savedEntriesBySession.delete(session.id);
        discardedId = session.id;
      }
      // The stored session goes first. If removing it fails, nothing else has
      // changed: the recording keeps its track, its location updates and its
      // status, and can still be saved or discarded again.
      await AsyncStorage.removeItem(SESSION_KEY);
      // Marked only once that succeeded: a discard that fails before this
      // leaves the recording on screen, and saving it after all must reach the
      // watch as saved.
      if (discardedId) {
        discardedSessionIds.add(discardedId);
        if (discardedSessionIds.size > MAX_SAVED_ENTRY_IDS) {
          const oldest = discardedSessionIds.values().next().value;
          if (oldest !== undefined) discardedSessionIds.delete(oldest);
        }
      }
      session = null;
      points = [];
      heartRate = { samples: [], batchIds: [] };
      publish();
      // The recording is gone now; what is left is tidying up. A leftover
      // track or heart rate cannot come back without its session, and the
      // next recording clears it before it starts.
      await stopUpdates();
      stopRecordingCues();
      try {
        await clearStoredPoints();
        await AsyncStorage.removeItem(HEART_RATE_KEY);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        addLog(
          `[GPS Recording] Could not clear the discarded track: ${message}`,
          'WARNING'
        );
      }
    } finally {
      discardingSessionId = null;
    }
  });
}

/**
 * Whether the recording followed its plan to the end: every step has run its
 * full length, counted in unpaused time. Starting the last step is not enough,
 * since stopping a minute into it is a run cut short.
 */
export function planCompleted(current: RecordingSession): boolean {
  if (!current.intervals) return false;
  return (
    intervalPosition(current.intervals.plan, elapsedSeconds(current), {
      cursor: current.intervals.cursor,
      meters: recordedMeters(),
    })?.done === true
  );
}

/** Seconds on the clock for a session, with pauses removed. */
export function elapsedSeconds(
  current: RecordingSession,
  now: number = Date.now()
): number {
  const end =
    current.status === 'finished'
      ? (current.finishedAt ?? now)
      : current.status === 'paused'
        ? (current.pausedAt ?? now)
        : now;
  return Math.max(0, (end - current.startedAt - current.pausedMs) / 1000);
}

/** Test seam: forgets in-memory state so the next call re-reads storage. */
export function resetRecordingStateForTests(): void {
  disposeFrameworkWatch();
  session = null;
  points = [];
  heartRate = { samples: [], batchIds: [] };
  autoPauseState = INITIAL_AUTO_PAUSE_STATE;
  autoPauseFixStats = { withSpeed: 0, withoutSpeed: 0, inaccurate: 0 };
  paceAlertState = INITIAL_PACE_ALERT_STATE;
  paceAlertStep = null;
  heartRateAlertState = INITIAL_HEART_RATE_ALERT_STATE;
  heartRateAlertStep = null;
  hydrated = null;
  queue = Promise.resolve();
  discardedSessionIds.clear();
  savingSessionId = null;
  discardingSessionId = null;
  publish();
}
