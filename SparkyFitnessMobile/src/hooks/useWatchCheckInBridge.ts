import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import WatchConnectivity, {
  type WatchBodyFatPoint,
  type WatchCheckInPayload,
  type WatchContextPayload,
  type WatchContainerPayload,
  type WatchExerciseSummaryPayload,
  type WatchHistoryPoint,
  type WatchSleepSnapshotPayload,
  type WatchWaterIntakePayload,
  type WatchWaterDeletePayload,
  type WatchWaterTapCancelPayload,
  type WatchWaterLogPayload,
  type WatchMedicationTakenPayload,
  type WatchServerSyncedPayload,
} from '../../modules/watch-connectivity';
import { ApiError } from '../services/api/errors';
import {
  upsertCheckIn,
  fetchMeasurementsRange,
  fetchWaterContainers,
  fetchWaterIntakeLive,
  fetchWaterIntakeLog,
  fetchWaterIntakeLogLive,
  deleteWaterIntakeLogEntry,
} from '../services/api/measurementsApi';
import { logDrinkOrQueue } from '../offline/logDrink';
import {
  cancelQueuedWaterDrink,
  getQueuedWaterDrinkEntryDate,
  getQueuedWaterDrinkStatus,
} from '../offline/waterHandOver';
import { accountGeneration } from '../offline/accountGeneration';
import {
  subscribeAccountChanged,
  subscribeUploadsConfirmed,
} from '../offline/events';
import {
  listMedications,
  listEntries,
  createEntry,
  deleteEntry,
  updateEntry,
} from '../services/api/medicationsApi';
import {
  glucoseContextQueryKeyRoot,
  medicationsListQueryKey,
  medicationsRootQueryKey,
  medicationEntriesQueryKey,
  measurementsQueryKey,
  measurementsRangeQueryKey,
  dailySummaryQueryKey,
  dailySummaryRootQueryKey,
  waterContainersQueryKey,
  waterIntakeLogQueryKey,
  waterIntakeLogRootQueryKey,
  waterIntakeRangeRootQueryKey,
  fastingCurrentQueryKey,
  fastingRootQueryKey,
} from './queryKeys';
import { invalidateIntakeKinetics } from './invalidateIntakeKinetics';
import { invalidateExerciseCache } from './invalidateExerciseCache';
import { refreshHealthSyncCache } from './refreshHealthSyncCache';
import { getTodayDate, addDays, getDeviceTimezone } from '../utils/dateUtils';
import { useDeviceTimezone } from './useDeviceClock';
import {
  medicationsForWatch,
  watchMedicationWrite,
} from '../utils/watchMedications';
import { invalidateMedicationEntryCaches } from './invalidateMedicationEntryCaches';
import { formatTimeLabel } from '../utils/entryTimeDisplay';
import { addLog } from '../services/LogService';
import { queryClient } from './queryClient';
import { usePreferences } from './usePreferences';
import {
  watchContainerDisplayUnit,
  watchContainerServingVolumeMl,
  watchWaterFromFoodMl,
} from '../utils/watchWater';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useDailySummary, type DailySummaryRawData } from './useDailySummary';
import { WATCH_PAGE_KEYS } from '../constants/watchPages';
import {
  watchHiddenPagesForContext,
  watchOffFeatures,
} from '../utils/watchPageFeatures';
import { useFeatureChoicesQuery } from './useFeatureChoices';
import { resolveKeyOrder } from '../utils/reorderUtils';
import { buildWatchGoalNutrients, shownInOrder } from '../utils/watchNutrients';
import { useCustomNutrients } from './useCustomNutrients';
import { useSleepDay } from './useSleepDay';
import { formatClockTime, resolveSleepZone } from '../utils/sleepDay';
import { getSessionCalories, getWorkoutSummary } from '../utils/workoutSession';
import { useTranslation } from 'react-i18next';
import type { CheckInMeasurement } from '../types/measurements';
import type { WorkoutPreset } from '../types/workoutPresets';
import { useSuggestedExercises } from './useSuggestedExercises';
import { useWorkoutPresets } from './useWorkoutPresets';
import { getActiveServerConfigId } from '../services/storage';
import {
  isPayloadForActiveServer,
  resolveWatchServerConfig,
  syncWatchServerCredentials,
} from '../services/watchServerCredentials';
import { useActiveWorkoutPlans } from './useActiveWorkoutPlan';
import { scheduledWorkoutsForWatch } from '../utils/workoutPlanSchedule';
import { useCurrentFast } from './useFasting';
import { toWatchFast } from '../utils/watchFast';
import {
  getRecordingPreferences,
  onRecordingPreferenceChange,
} from '../services/gpsRecordingService';
import { useRunProgram } from '../services/runProgramService';
import { suggestedPaceRangesFromRace } from '../utils/suggestedRanges';
import { buildWatchRunPlans } from '../utils/watchRunPlans';
import { useZone2HeartRateBand } from './useZone2HeartRateBand';
import { useWatchHeartRateZoneFloors } from './useWatchHeartRateZoneFloors';
import {
  getWatchIndoorScale,
  onWatchIndoorScaleChange,
} from '../services/watchIndoorScale';
import { presetName } from '../components/recording/IntervalSetup';
import { programWorkoutLabel } from '../components/recording/RunProgramCard';
import { getAppLocale } from '../localization';
import {
  hasMeasuredSleepStages,
  normalizeEnergyUnit,
  sleepScoreOf,
} from '@workspace/shared';
import { finiteNumberOr, finiteNumberOrNull } from '../utils/watchPayload';
import { buildGarminSnapshot } from '../utils/garminSnapshot';
import {
  garminAccountEpoch,
  getGarminSync,
  stopGarminWhenDisabled,
  type GarminSync,
} from '../services/garminSync';
import { isGarminWatchEnabled } from '../constants/garmin';

/** Saved workouts the watch may start. Presets with no exercises are omitted:
 * the server rejects a session that has none. */
/** The distance unit the watch shows weighted carries in: miles → yards, else metres. */
export function watchDistanceUnit(
  preference: string | null | undefined
): 'km' | 'miles' {
  return preference === 'miles' ? 'miles' : 'km';
}

export function startableWorkoutsForWatch(
  presets: readonly Pick<WorkoutPreset, 'id' | 'name' | 'exercises'>[]
): { presetId: string; name: string }[] {
  return presets
    .filter(
      (preset) => preset.name.trim() !== '' && preset.exercises.length > 0
    )
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((preset) => ({ presetId: String(preset.id), name: preset.name }));
}

/** Most exercises offered to the watch's Add Exercise list. */
const WATCH_SUGGESTED_EXERCISE_LIMIT = 20;

/**
 * The exercises the watch can add to a running workout: recent ones first,
 * then the most used, each once.
 */
export function suggestedExercisesForWatch(
  recent: readonly { id: string; name: string }[],
  top: readonly { id: string; name: string }[]
): { exerciseId: string; name: string }[] {
  const seen = new Set<string>();
  const result: { exerciseId: string; name: string }[] = [];
  for (const exercise of [...recent, ...top]) {
    if (seen.has(exercise.id) || exercise.name.trim() === '') continue;
    seen.add(exercise.id);
    result.push({ exerciseId: exercise.id, name: exercise.name });
    if (result.length === WATCH_SUGGESTED_EXERCISE_LIMIT) break;
  }
  return result;
}

/**
 * A watch this hook can reach: an Apple Watch or Wear OS watch
 * (`isSupported`), or a Garmin one where this install uses Garmin
 * (`isGarminWatchEnabled`). A Garmin `requestContext` arrives as
 * `onContextRequest` like a Wear OS one, so the same listeners serve both.
 */
export function hasWatchTransport(): boolean {
  if (!WatchConnectivity) return false;
  return WatchConnectivity.isSupported() || isGarminWatchEnabled();
}

/**
 * Runs one send, logging a failure instead of passing it on. Answers whether
 * it went through.
 */
async function sendLoggingFailure(
  send: () => Promise<void> | undefined,
  failure: string
): Promise<boolean> {
  try {
    await send();
    return true;
  } catch (error) {
    addLog(`${failure}: ${String(error)}`, 'WARNING');
    return false;
  }
}

/**
 * Hands one context push to every transport there is: the context itself to
 * an Apple Watch or Wear OS watch, and its Garmin snapshot to the Garmin sync,
 * which decides what each Garmin watch still needs.
 *
 * Each is sent on its own, so one failing does not hold the other back. Both
 * are started before anything is awaited, so a newer push cannot slip in
 * between and leave one transport on an older context than the other. Only
 * the Apple Watch / Wear OS send is awaited: a Garmin delivery can take up to
 * the native send timeout per watch, and callers such as the Wear OS
 * medication queue wait for this before taking the next tick. The Garmin sync
 * keeps each watch's sends in order itself.
 *
 * `garminEpoch` is `garminAccountEpoch()` from when the push started
 * building, so the sync drops a snapshot built before an account clear. Null
 * (no Garmin sync then) publishes nothing to Garmin.
 *
 * `watchOutbound` is false while no Apple Watch or Wear OS watch is paired:
 * the push then goes to Garmin only.
 *
 * Answers whether the context reached the Apple Watch / Wear OS transport:
 * false when that send failed or there is none.
 */
export async function sendContextToWatches(
  context: WatchContextPayload,
  garminEpoch: number | null,
  watchOutbound: boolean
): Promise<boolean> {
  const watch = WatchConnectivity;
  if (!watch) return false;
  const contextSent =
    watchOutbound && watch.isSupported()
      ? sendLoggingFailure(
          () => watch.updateContext(context),
          'Watch context push failed'
        )
      : Promise.resolve(false);
  const garmin = getGarminSync();
  if (garmin && garminEpoch !== null) {
    void sendLoggingFailure(
      () => garmin.publish(buildGarminSnapshot(context), garminEpoch),
      'Garmin snapshot push failed'
    );
  }
  return contextSent;
}

/**
 * Keeps the Garmin sync told about the watches: which there are (seeded from
 * `startGarmin()` and `garminStatus()`, then every `onGarminStatusChange`) and
 * which one needs the latest snapshot in full (`onGarminResync`: it
 * connected, asked, or the Connect IQ SDK became ready). Returns the cleanup.
 *
 * Not tied to the server answering: a resend needs only the last snapshot
 * (or, before this runtime has published one, the native cache's copy), so a
 * watch that connects or asks while the server is unreachable still gets it.
 *
 * Does nothing until `isGarminWatchEnabled()`, which is asked again each time
 * the app comes to the foreground. That is also when the link is started
 * again and the watches read again, so Garmin Connect installed while the app
 * ran, and a watch paired meanwhile, are picked up: the Connect IQ SDK reports
 * neither by itself. The handlers look the sync up when they run, so they
 * follow `getGarminSync()`.
 *
 * Where this install does not use Garmin when it subscribes (app start), the
 * native link is also turned off once (`stopGarminWhenDisabled`): the native
 * side may have started it on its own from a flag an earlier development
 * build left. Not on later foregrounds, so nothing stops a link that a
 * foreground in this run started.
 *
 * The cleanup also forgets what every watch holds: with no listener the
 * native side replays its cache by itself, so the records may be wrong when
 * this subscribes again, and the next push is then sent in full.
 */
// The mounted subscription's `link`, so a change that can turn Garmin on
// while the app is in front (the simulator switch) links at once.
let relinkGarmin: (() => void) | null = null;

/**
 * Links the Garmin sync now when the bridge is mounted, as a return to the
 * foreground does. For the simulator switch in Settings → Garmin, which can
 * make `isGarminWatchEnabled()` true without leaving the app.
 */
export function relinkGarminSync(): void {
  relinkGarmin?.();
}

export function subscribeGarminSync(
  onAvailable?: (available: boolean) => void
): () => void {
  const watch = WatchConnectivity;
  if (!watch) return () => {};
  void stopGarminWhenDisabled();
  let subscriptions: { remove: () => void }[] | null = null;
  let linked: GarminSync | null = null;
  // The stale-watch sweep concluded (`clearStaleWatches`), or one runs now:
  // until it concludes, each link tries again.
  let reconciled = false;
  let sweeping = false;

  // `onAvailable` hears, on every attempt (mount, foreground, relink), whether
  // Garmin is there: it can also go (the simulator switch off, Garmin Connect
  // removed while the app runs).
  const link = () => {
    const garmin = getGarminSync();
    if (!garmin) {
      onAvailable?.(false);
      return;
    }
    linked = garmin;
    if (!subscriptions) {
      subscriptions = [
        watch.addListener('onGarminResync', ({ deviceId }) => {
          void getGarminSync()?.resync(deviceId);
        }),
        watch.addListener('onGarminStatusChange', (status) => {
          getGarminSync()?.updateStatus(status);
        }),
      ];
    }
    onAvailable?.(true);
    // Listening before starting, so the status events the start causes are
    // not missed. An answer that lands after a newer status event is dropped
    // by the sync itself, so this needs no guard of its own. A watch that
    // connected before JS listened heard nothing: one that missed the last
    // account clear gets it now (`clearStaleWatches`). The sweep runs on each
    // link until it concludes (an unreadable cache, or a watch list not known
    // yet, says nothing), and never again after that.
    const sweep = !reconciled && !sweeping;
    if (sweep) sweeping = true;
    void garmin
      .start()
      .then(() => garmin.refreshDevices())
      .then(() => (sweep ? garmin.clearStaleWatches() : undefined))
      .then(
        (concluded) => {
          if (!sweep) return;
          sweeping = false;
          if (concluded === true) reconciled = true;
        },
        () => {
          if (sweep) sweeping = false;
        }
      );
  };

  link();
  relinkGarmin = link;
  const appStateSub = AppState.addEventListener('change', (state) => {
    if (state === 'active') link();
  });
  return () => {
    if (relinkGarmin === link) relinkGarmin = null;
    appStateSub.remove();
    for (const subscription of subscriptions ?? []) subscription.remove();
    linked?.forgetAll();
  };
}

/**
 * Mounts `subscribeGarminSync` for as long as the bridge hook is mounted,
 * whether or not the server answers. Answers whether the sync is linked:
 * already true when Garmin was available at mount, and read again whenever
 * the link is (every return to the foreground, the simulator switch). While
 * it is true the bridge keeps its queries and pushes on without a paired
 * watch; when it turns true after mount (the simulator switch, Garmin Connect
 * installed while the app runs) the bridge sets up the listeners it skipped
 * and pushes the current context, and when Garmin goes, that gate closes
 * again.
 */
export function useGarminWatchSync(): boolean {
  const [linked, setLinked] = useState(() => getGarminSync() !== null);
  useEffect(() => subscribeGarminSync(setLinked), []);
  return linked;
}

/** Clamps a goal-progress fraction to 0...1 — passing a goal always reads as 1. */
function goalProgress(consumed: number, goal: number): number {
  if (!Number.isFinite(consumed) || !Number.isFinite(goal) || goal <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, consumed / goal));
}

/** Step goal sent to the watch when the user has not set one. */
const DEFAULT_WATCH_STEP_GOAL = 10000;

/**
 * True only when the server explicitly rejected a request with a permanent 4xx
 * validation/client error (excluding 408 timeout and 429 rate-limit).
 * Transient network/socket/background-freeze errors return false so the watch
 * retains its optimistic check-off as QUEUED instead of reverting it.
 */
export function isPermanentWatchClientRejection(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  return (
    error.statusCode >= 400 &&
    error.statusCode < 500 &&
    error.statusCode !== 408 &&
    error.statusCode !== 429
  );
}

/** Days of history relayed to the watch — matches the watch's 14-day chart. */
const HISTORY_DAYS = 14;

/**
 * Builds the 14-day weight/body-fat history and resolves the latest independent
 * weight and body-fat seeds so a weigh-in without impedance never hides an
 * earlier smart-scale body-fat reading.
 */
export function resolveWatchBodyMetrics(
  byDay: ReadonlyMap<
    string,
    {
      weight?: number | null;
      bodyFat?: number | null;
      steps?: number | null;
    }
  >,
  today: string,
  historyDays: number = HISTORY_DAYS
): {
  history: WatchHistoryPoint[];
  bodyFatHistory: WatchBodyFatPoint[];
  todayWeightKg: number | null;
  todayBodyFatPercentage: number | null;
  lastWeightKg: number | null;
  lastBodyFatPercentage: number | null;
  lastBodyFatDate: string | null;
  lastEntryDate: string | null;
} {
  const history: WatchHistoryPoint[] = [];
  const bodyFatHistory: WatchBodyFatPoint[] = [];
  let latestPriorBodyFat: number | null = null;
  let latestPriorBodyFatDay: string | null = null;
  for (let i = 0; i < historyDays; i++) {
    const day = addDays(today, -(historyDays - 1 - i));
    const row = byDay.get(day);
    const validBf =
      row?.bodyFat != null && Number.isFinite(row.bodyFat) && row.bodyFat > 0
        ? row.bodyFat
        : null;
    if (validBf != null) {
      bodyFatHistory.push({
        day,
        bodyFatPercentage: validBf,
      });
    }
    if (day !== today && validBf != null) {
      latestPriorBodyFat = validBf;
      latestPriorBodyFatDay = day;
    }
    if (row?.weight != null && Number.isFinite(row.weight) && row.weight > 0) {
      history.push({
        day,
        weightKg: row.weight,
        bodyFatPercentage: validBf,
      });
    }
  }

  const todayRow = byDay.get(today);
  const todayWeightKg =
    todayRow?.weight != null && todayRow.weight > 0 ? todayRow.weight : null;
  const todayBodyFatPercentage =
    todayRow?.bodyFat != null &&
    Number.isFinite(todayRow.bodyFat) &&
    todayRow.bodyFat > 0
      ? todayRow.bodyFat
      : null;

  const lastWithWeight =
    [...history].reverse().find((point) => point.day !== today) ??
    [...history].reverse()[0];

  const lastBodyFatPercentage = latestPriorBodyFat ?? todayBodyFatPercentage;
  const lastBodyFatDate =
    latestPriorBodyFatDay ?? (todayBodyFatPercentage != null ? today : null);

  return {
    history,
    bodyFatHistory,
    todayWeightKg,
    todayBodyFatPercentage,
    lastWeightKg: lastWithWeight?.weightKg ?? null,
    lastBodyFatPercentage,
    lastBodyFatDate,
    lastEntryDate: lastWithWeight?.day ?? null,
  };
}

/**
 * Merges ordinary phone-write acks and qualifying direct Watch -> Server acks
 * into the watch context's bounded 20-item `ackedClientIds` window while
 * reserving capacity for ordinary phone-write acks (10 ordinary + 10 direct,
 * redistributing unused slots from either side) so a burst of 20 direct acks
 * can never displace ordinary phone-write acks.
 */
export function mergeWatchAckedClientIds(
  ordinaryAcked: readonly string[],
  directAcked: readonly string[],
  limit = 20,
  reservedOrdinary = 10,
  publishedDirectIds?: ReadonlySet<string>
): string[] {
  const ordinaryUnique: string[] = [];
  const ordinarySet = new Set<string>();
  for (let i = ordinaryAcked.length - 1; i >= 0; i -= 1) {
    const id = ordinaryAcked[i];
    if (!id || ordinarySet.has(id)) continue;
    ordinarySet.add(id);
    ordinaryUnique.unshift(id);
  }
  const directUnique: string[] = [];
  const directSet = new Set<string>();
  for (let i = directAcked.length - 1; i >= 0; i -= 1) {
    const id = directAcked[i];
    if (!id || ordinarySet.has(id) || directSet.has(id)) continue;
    directSet.add(id);
    directUnique.unshift(id);
  }
  const guaranteedOrdinary = Math.min(ordinaryUnique.length, reservedOrdinary);
  const directTake = Math.min(
    directUnique.length,
    Math.max(0, limit - guaranteedOrdinary)
  );
  const ordinaryTake = Math.min(
    ordinaryUnique.length,
    Math.max(0, limit - directTake)
  );
  const keptOrdinary =
    ordinaryTake > 0 ? ordinaryUnique.slice(-ordinaryTake) : [];
  let keptDirect: string[] = [];
  if (directTake > 0) {
    if (!publishedDirectIds) {
      keptDirect = directUnique.slice(-directTake);
    } else {
      const unpublishedDirect = directUnique.filter(
        (id) => !publishedDirectIds.has(id)
      );
      if (unpublishedDirect.length >= directTake) {
        keptDirect = unpublishedDirect.slice(0, directTake);
      } else {
        const publishedDirect = directUnique.filter((id) =>
          publishedDirectIds.has(id)
        );
        const publishedTake = directTake - unpublishedDirect.length;
        keptDirect = [
          ...(publishedTake > 0 ? publishedDirect.slice(-publishedTake) : []),
          ...unpublishedDirect,
        ];
      }
    }
  }
  return [...keptOrdinary, ...keptDirect];
}

/**
 * Every day-scoped figure, blanked.
 *
 * Sent instead of the real ones whenever this hook's data belongs to a
 * different calendar day than the push does. The watch's mapper returns nil for
 * both snapshots when the three calorie figures or the two water figures are
 * missing, so this lands as "not synced yet" on the pages and an empty
 * complication — the honest answer, and one the wearer can tell apart from a
 * real zero.
 *
 * All of them, not the stale half: a payload the watch can only partly trust is
 * worse than an empty one, because nothing marks which half is which.
 */
const NO_FIGURES_FOR_TODAY = {
  calorieGoalProgress: null,
  proteinGoalProgress: null,
  carbsGoalProgress: null,
  fatGoalProgress: null,
  caloriesConsumed: null,
  caloriesBurned: null,
  caloriesRemaining: null,
  proteinConsumed: null,
  proteinGoal: null,
  carbsConsumed: null,
  carbsGoal: null,
  fatConsumed: null,
  fatGoal: null,
  waterConsumedMl: null,
  waterFromFoodMl: null,
  waterLog: [] as WatchWaterLogPayload[],
  medications: null,
  goalNutrients: null,
  sleep: null,
  exerciseSummary: null,
} as const;

/**
 * Turns a `logged_at` timestamp into the 'HH:MM' shape `formatTimeLabel`
 * expects, in the device's own timezone.
 *
 * Deliberately not `toISOString().slice(11, 16)`: that reads the time back in
 * UTC, which shifts it by an hour or two for Adam (UTC+1/+2) — the same
 * timezone anti-pattern this repo already avoids for calendar dates.
 */
function localHourMinute(timestamp: string): string | null {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/**
 * Where the watch ack bookkeeping survives a restart of the JS layer.
 *
 * Without it, `handledWaterClientIdsRef` and `ackedClientIdsRef` came back empty
 * on every reload, and since `clientId` is never sent to the server there is no
 * idempotency at the write boundary to fall back on. Only settled ids are kept
 * here; see `persistAckState` for why an in-flight reservation must not be. A tap that was written but
 * whose ack never reached the watch would then be re-sent by
 * `resendQueuedWaterTaps`, written a second time, and — the acked list being
 * empty too — never settle, so it re-sent again on every reconnect. Each round
 * added another serving to the day.
 */
const ACK_STATE_STORAGE_KEY = 'sparky.watch.ackState.v1';

/**
 * Cap on the stored dedupe set. The in-memory set is unbounded within a session,
 * which is harmless; on disk it would grow forever. Insertion order is preserved
 * by `Set`, so this keeps the most recent ids — far more than a day of taps.
 */
const STORED_HANDLED_ID_LIMIT = 200;

type DirectAckDomain = 'water' | 'fasting' | 'medications' | 'checkIn';

/** Persisted direct Watch -> Server ack with full provenance (always freshness-gated). */
type StoredDirectAck = {
  clientId: string;
  ownerId: string;
  domain: DirectAckDomain;
  day: string;
};

/** Ids the watch may still ask about after a restart. */
type StoredAckState = {
  handledClientIds?: string[];
  handledWaterClientIds?: string[];
  /** Ordinary phone-write acks only (immediately replayable across restarts). */
  ackedClientIds?: string[];
  failedClientIds?: string[];
  /** Direct Watch -> Server acks retained with provenance across restarts. */
  directAcks?: StoredDirectAck[];
  /** Legacy key read on hydration for backwards compatibility. */
  pendingDirectAcks?: StoredDirectAck[];
  /** Persisted cancelled water taps so late DataItems are dropped across restarts. */
  cancelledWaterTaps?: { ownerId: string; clientId: string }[];
  /** Persisted created water log entry ids for compensating cancellation deletes. */
  createdWaterEntries?: {
    ownerId: string;
    clientId: string;
    entryId: string;
  }[];
  /** Persisted in-flight/unknown-outcome water taps keyed by owner + clientId. */
  uncertainWaterWrites?: {
    ownerId: string;
    clientId: string;
    entryDate: string;
  }[];
};

type DirectAckEntry = StoredDirectAck & {
  dailySummaryUpdatedAt: number;
  waterLogUpdatedAt: number;
  fastUpdatedAt: number;
  medicationsUpdatedAt: number;
  measurementsUpdatedAt: number;
  minFlushVersion: number;
  /**
   * True for entries restored from disk after a restart: must observe a fresh
   * qualifying query load in the current session before publishing in context.
   */
  requiresCurrentSessionFetch: boolean;
  publishedInCurrentSession: boolean;
};

function isDirectAckDomain(value: unknown): value is DirectAckDomain {
  return (
    value === 'water' ||
    value === 'fasting' ||
    value === 'medications' ||
    value === 'checkIn'
  );
}

const QUEUED_WATER_OUTBOX_PREFIX = '__queued__:';
const COMMITTED_WATER_NO_ROW_ID = '__committed_no_row_id__';

function extractCreatedWaterEntryId(response: unknown): string | null {
  if (!response || typeof response !== 'object') return null;
  const rec = response as Record<string, unknown>;
  for (const key of ['log_entry_id', 'water_intake_entry_id', 'entry_id']) {
    const val = rec[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  const nested = rec.entry;
  if (nested && typeof nested === 'object') {
    const nestedId = (nested as Record<string, unknown>).id;
    if (typeof nestedId === 'string' && nestedId.trim().length > 0) {
      return nestedId.trim();
    }
  }
  return null;
}

/**
 * Bridges Apple Watch and Wear OS check-ins to the SparkyFitness server.
 *
 * The watch cannot call the API itself (auth lives here), so it captures weight
 * and body fat locally and hands them over via WatchConnectivity. This hook
 * writes them with the normal check-in upsert, acknowledges them so the watch can
 * stop showing "queued", and pushes back fresh seed values plus recent history so
 * the watch's Digital Crown starts from the right number.
 *
 * Serves the Apple Watch, Wear OS and Garmin watches (`hasWatchTransport`) on
 * iOS and Android; a no-op where there is none.
 */
export function useWatchCheckInBridge(
  enabled: boolean,
  outboundEnabled: boolean = true
): void {
  // Garmin on its own, gated on `isGarminWatchEnabled()` inside rather than
  // on `enabled`: answering a Garmin watch needs no server.
  const garminLinked = useGarminWatchSync();
  // The Apple Watch / Wear OS sends wait for a paired watch
  // (`outboundEnabled`). What a context push needs (the queries it is built
  // from, and the push itself) also runs while the Garmin sync is linked, since
  // the Garmin snapshot is built from the same context.
  const watchOutbound = enabled && outboundEnabled;
  const outboundActive = enabled && (outboundEnabled || garminLinked);
  const outboundActiveRef = useRef(outboundActive);
  const watchOutboundRef = useRef(watchOutbound);
  // Ordinary phone-write acks relayed inside the application context (which is
  // latest-value-only and survives the watch app being asleep). Direct watch
  // acks are kept separately in `directAcksRef` with full provenance so they
  // are never downgraded into unvalidated replayable acks.
  const ackedClientIdsRef = useRef<string[]>([]);
  // Direct Watch -> Server acks with provenance (`ownerId`, `domain`, `day`),
  // persisted separately and always freshness-gated before publication.
  const directAcksRef = useRef(new Map<string, DirectAckEntry>());
  const nextDirectAckFlushVersionRef = useRef(0);
  // Bounded owner-scoped cancellation tracking for pending Wear OS water taps
  // undone on the wrist before phone confirmation arrives.
  const cancelledWaterTapIdsRef = useRef(new Map<string, Set<string>>());
  const createdWaterEntryIdByTapRef = useRef(
    new Map<string, Map<string, string>>()
  );
  const uncertainWaterWritesRef = useRef(
    new Map<string, Map<string, string>>()
  );
  const waterRefreshSeqRef = useRef(new Map<string, number>());
  // Increments on every `pushContext` call, so each one can tell whether it is
  // still the newest by the time it has something to send.
  const pushGenerationRef = useRef(0);
  useEffect(() => {
    outboundActiveRef.current = outboundActive;
    watchOutboundRef.current = watchOutbound;
    if (!outboundActive) {
      pushGenerationRef.current += 1;
    }
  }, [outboundActive, watchOutbound]);
  // Guards against a queued transfer being delivered twice — WatchConnectivity
  // makes no once-only promise.
  const handledClientIdsRef = useRef<Set<string>>(new Set());
  // Same guard for water taps. Kept as its own set (rather than sharing
  // handledClientIdsRef) since check-in ids and water-tap ids are separate
  // namespaces the watch generates independently.
  const handledWaterClientIdsRef = useRef<Set<string>>(new Set());
  // And for medication doses. In memory only: the write reads the day's entries
  // first, so a redelivery after a restart finds the dose already logged
  // instead of needing a persisted reservation to stay safe.
  const handledMedicationClientIdsRef = useRef<Set<string>>(new Set());
  // Client ids the server refused. Rides in every context push beside
  // `ackedClientIds`, so a failed water tap reaches a watch whose phone was
  // never reachable — the immediate `sendAck` below can't manage that, and the
  // watch would otherwise show the tap as queued indefinitely.
  const failedClientIdsRef = useRef<string[]>([]);
  // Resolves once the persisted ack state has been merged in. Every write
  // handler awaits it before consulting its dedupe set: a queued transfer can be
  // delivered the instant the JS layer boots, and a dedupe set that hasn't
  // loaded yet is no dedupe at all — which is the failure this exists to close.
  const ackStateHydrationRef = useRef<Promise<void> | null>(null);

  // Shared, already-cached query (30 min stale time) — reading it here adds no
  // extra fetch. 'st_lbs' collapses to 'lbs' for the watch: its crown dial only
  // has room for one number, not a stone+lb split.
  const { preferences } = usePreferences();
  // Device-local settings the watch's haptics follow.
  const hapticsEnabled = useAppPreferencesStore((s) => s.hapticsEnabled);
  const watchRpeEnabled = useAppPreferencesStore((s) => s.watchRpeEnabled);
  const watchSetScreenMetrics = useAppPreferencesStore(
    (s) => s.watchSetScreenMetrics
  );
  const watchUpNextPage = useAppPreferencesStore((s) => s.watchUpNextPage);
  const watchLargerText = useAppPreferencesStore((s) => s.watchLargerText);
  const watchNewWorkout = useAppPreferencesStore((s) => s.watchNewWorkout);
  const watchWorkoutCountdown = useAppPreferencesStore(
    (s) => s.watchWorkoutCountdown
  );
  const watchHoldCountdown = useAppPreferencesStore(
    (s) => s.watchHoldCountdown
  );
  const watchWorkoutTopLine = useAppPreferencesStore(
    (s) => s.watchWorkoutTopLine
  );
  const watchDoubleTapEnabled = useAppPreferencesStore(
    (s) => s.watchDoubleTapEnabled
  );
  const restAlertsEnabled = useAppPreferencesStore(
    (s) => s.notificationsEnabled && s.restTimerNotificationsEnabled
  );
  // Settings → Apple Watch: which pages the watch shows, in what order.
  // Device-local, so it rides the context rather than the server.
  const watchPageOrder = useAppPreferencesStore((s) => s.watchPageOrder);
  const hiddenWatchPages = useAppPreferencesStore((s) => s.hiddenWatchPages);
  // An account change clears the query cache, which does not tell the
  // queries this hook has mounted, as it lives outside the screens. The
  // account-changed event renders it again, so they read the new account
  // and the watch is not left with the previous account's feature choices.
  const currentAccountGeneration = useSyncExternalStore(
    subscribeAccountChanged,
    accountGeneration
  );
  const previousAccountGenerationRef = useRef(currentAccountGeneration);
  // Settings → Features (#3487): a page of a feature that is off leaves the
  // watch too. Undefined while the choices are not known, and then the
  // context leaves both keys out so the watch keeps what it last had.
  const { data: featureChoices } = useFeatureChoicesQuery();
  const watchFeaturesOff = useMemo(
    () => watchOffFeatures(featureChoices),
    [featureChoices]
  );
  const watchHiddenPages = useMemo(
    () =>
      watchFeaturesOff === undefined
        ? undefined
        : watchHiddenPagesForContext(hiddenWatchPages, watchFeaturesOff),
    [hiddenWatchPages, watchFeaturesOff]
  );
  const medicationsOff = watchFeaturesOff?.includes('medications') ?? false;
  const fastingOff = watchFeaturesOff?.includes('fasting') ?? false;
  // And which nutrients its Goals page lists, in order.
  const watchNutrientOrder = useAppPreferencesStore(
    (s) => s.watchNutrientOrder
  );
  const shownWatchNutrients = useAppPreferencesStore(
    (s) => s.shownWatchNutrients
  );
  // And how its workout page takes weight and reps.
  const watchSetInputStyle = useAppPreferencesStore(
    (s) => s.watchSetInputStyle
  );
  const wearSetInputStyle = useAppPreferencesStore((s) => s.wearSetInputStyle);
  const focusHoldAtZero = useAppPreferencesStore((s) => s.focusHoldAtZero);
  const { t } = useTranslation();
  // Units for the custom nutrients the Goals page may list. Rides the same
  // cached query the nutrition screens use.
  const { customNutrients } = useCustomNutrients({ enabled: outboundActive });
  const weightUnit: 'kg' | 'lbs' =
    preferences?.default_weight_unit === 'lbs' ||
    preferences?.default_weight_unit === 'st_lbs'
      ? 'lbs'
      : 'kg';
  // A weighted carry's distance follows the phone's distance unit: the watch
  // shows metres, or yards when the phone is set to miles.
  const distanceUnit = watchDistanceUnit(preferences?.default_distance_unit);
  const energyUnit = normalizeEnergyUnit(preferences?.energy_unit);
  const { status: programStatus, enabled: programEnabled } = useRunProgram();
  // The learned indoor distance factor, re-read whenever a correction
  // changes it, so the next context push carries the new value.
  const [indoorDistanceScale, setIndoorDistanceScale] = useState<{
    walk: number;
    run: number;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const load = () => {
      void getWatchIndoorScale().then((scale) => {
        if (active) setIndoorDistanceScale(scale);
      });
    };
    load();
    const unsubscribe = onWatchIndoorScaleChange(load);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const paceReferenceRace = useAppPreferencesStore((s) => s.paceReferenceRace);
  const paceReferenceOnWatch = useAppPreferencesStore(
    (s) => s.paceReferenceOnWatch
  );
  // Race-based pace ranges for the program workout offered on the watch, when
  // the person has set a race and asked for them there. Runs only.
  const watchPaceRanges = useMemo(
    () =>
      paceReferenceOnWatch &&
      paceReferenceRace &&
      programStatus?.program.activity !== 'walk'
        ? suggestedPaceRangesFromRace(paceReferenceRace, 'run')
        : null,
    [paceReferenceOnWatch, paceReferenceRace, programStatus]
  );
  const zone2Band = useZone2HeartRateBand(outboundActive);
  const heartRateZoneFloors = useWatchHeartRateZoneFloors(outboundActive);
  const runPlans = useMemo(
    () =>
      buildWatchRunPlans(
        t,
        { status: programStatus, enabled: programEnabled },
        {
          program: (status) => programWorkoutLabel(t, status),
          preset: (id) => presetName(t, id),
        },
        watchPaceRanges,
        zone2Band
      ),
    [t, programStatus, programEnabled, watchPaceRanges, zone2Band]
  );
  const { presets } = useWorkoutPresets({ enabled: outboundActive });
  // Not read while Fasting is off in the app. The watch is then told there is
  // no fast, whatever is cached, with `fastKnown: true`: a push that carries
  // neither `fast` nor `fastKnown` keeps the watch's last fast (a `fast: null`
  // is stripped on its way to the Apple Watch), which would leave a clock
  // running on a complication.
  const fastQuery = useCurrentFast({
    enabled: outboundActive && !fastingOff,
  });
  const fast = fastQuery.data;
  const fastRenderedUpdatedAt = fastQuery.dataUpdatedAt ?? 0;
  const watchFast = useMemo(
    () => (fastingOff ? null : toWatchFast(fast)),
    [fastingOff, fast]
  );
  const startableWorkouts = useMemo(
    () => startableWorkoutsForWatch(presets),
    [presets]
  );
  const { recentExercises, topExercises } = useSuggestedExercises({
    enabled: outboundActive,
  });
  const suggestedExercises = useMemo(
    () => suggestedExercisesForWatch(recentExercises, topExercises),
    [recentExercises, topExercises]
  );

  // The calendar day everything below describes.
  //
  // State rather than a bare `getTodayDate()` call, because this hook is
  // mounted for the life of the app and midnight re-renders nothing on its own.
  // Left as a plain call, the query stayed on yesterday's key while
  // `pushContext` stamped its payload with today's date — the watch then had
  // today's numbers, by its own reckoning, and every staleness guard it owns
  // passed on data from the day before.
  const [summaryDate, setSummaryDate] = useState(getTodayDate);
  // What day it is depends on the timezone, so a change of it can move the day too.
  // Roll onto the new day in the same render: left to the next watch event, the push
  // this change triggers would send the old day's empty workout list and no day figures.
  const deviceTimezone = useDeviceTimezone();
  const [seenTimezone, setSeenTimezone] = useState(deviceTimezone);
  if (seenTimezone !== deviceTimezone) {
    setSeenTimezone(deviceTimezone);
    // Read when React applies the update: a plain call here has no inputs, so the
    // compiler may keep the date from an earlier render.
    setSummaryDate(() => getTodayDate());
  }
  const summaryDateRef = useRef(summaryDate);
  useEffect(() => {
    summaryDateRef.current = summaryDate;
  }, [summaryDate]);
  // Bumped after a direct watch water sync finishes refetching active water
  // queries so a post-render pushContext advertises the direct clientId
  // alongside the freshly committed water snapshot.
  const [directAckFlushVersion, setDirectAckFlushVersion] = useState(0);

  /**
   * Rolls this hook onto the current day if the clock has moved past it.
   *
   * Returns the same value when it hasn't, so React bails out rather than
   * re-rendering on every inbound watch event. Called from the event handlers
   * and the foreground listener — all places a fresh day plausibly first
   * becomes noticeable.
   */
  const catchUpToToday = useCallback(() => {
    setSummaryDate((current) => {
      const today = getTodayDate();
      return current === today ? current : today;
    });
  }, []);

  // Always today's summary regardless of what date the Dashboard happens to
  // have selected — this hook seeds the watch, which only ever cares about
  // today. Same underlying query the Dashboard uses, so this rides its cache
  // rather than adding a second fetch when both are mounted.
  const { summary: dailySummary, dataUpdatedAt: dailySummaryHookUpdatedAt } =
    useDailySummary({
      date: summaryDate,
      enabled: outboundActive,
    });
  const dailySummaryRenderedUpdatedAt = dailySummaryHookUpdatedAt ?? 0;

  // What the diary's plan banner offers today, so the watch's workout page can
  // put it first. Same query and completion rule as that banner.
  const { plans: activePlans } = useActiveWorkoutPlans(summaryDate, {
    enabled: outboundActive,
  });
  const dayExerciseEntries = dailySummary?.exerciseEntries;
  const scheduledWorkouts = useMemo(
    () =>
      dayExerciseEntries === undefined
        ? []
        : scheduledWorkoutsForWatch(activePlans, dayExerciseEntries, {
            scheduledToday: t(
              'exerciseSummary.scheduledToday',
              'Scheduled Today'
            ),
            sessionOf: (current, total) =>
              t(
                'exerciseSummary.sessionNumber',
                'Session {{current}} of {{total}}',
                { current, total }
              ),
          }),
    [activePlans, dayExerciseEntries, t]
  );

  // EVERY calorie figure sent to the watch comes from this one object — the
  // same one the phone's own summary bar (DiaryCalorieMacroSummary) and the
  // iOS home-screen widget read.
  //
  // The flatter `summary.caloriesBurned` / `caloriesConsumed` /
  // `remainingCalories` fields are rawer inputs and do NOT agree with it:
  // `calorieBalance.burned` accounts for the day's exercise source
  // (logged / active / steps / none) and BMR, and `.eaten` has supplement
  // doses folded in. Reading those instead is what made the watch show 993
  // burned against the phone's 607. Issue #2094 was this same class of bug
  // one layer up, which is why the balance is computed in exactly one place.
  const balance = dailySummary?.calorieBalance;

  // Null when there is no summary at all, 0 only when a summary says there is
  // no goal. These feed the complication rings, and the two cases are not the
  // same claim: a 0 the watch can't tell apart from "nothing logged yet" drew
  // an empty ring for today while the Goals page next to it said "not synced
  // yet" — the same page/complication divergence we chased before, in reverse.
  const calorieGoalProgress = dailySummary
    ? balance &&
      Number.isFinite(balance.goal) &&
      balance.goal > 0 &&
      Number.isFinite(balance.progress)
      ? Math.max(0, Math.min(1, balance.progress / 100))
      : 0
    : null;
  const proteinGoalProgress = dailySummary
    ? goalProgress(dailySummary.protein.consumed, dailySummary.protein.goal)
    : null;
  const carbsGoalProgress = dailySummary
    ? goalProgress(dailySummary.carbs.consumed, dailySummary.carbs.goal)
    : null;
  const fatGoalProgress = dailySummary
    ? goalProgress(dailySummary.fat.consumed, dailySummary.fat.goal)
    : null;

  // Totals behind the watch's Goals page: eaten on the left, remaining in the
  // ring, burned on the right. Null rather than 0 while the summary is still
  // loading, so the watch can show dashes instead of a convincing-looking
  // zero it has no way to tell apart from a real "nothing logged yet".
  const caloriesConsumed = finiteNumberOrNull(balance?.eaten);
  const caloriesBurned = finiteNumberOrNull(balance?.burned);
  const caloriesRemaining = finiteNumberOrNull(balance?.remaining);
  const proteinConsumed = finiteNumberOrNull(dailySummary?.protein.consumed);
  const proteinGoal = finiteNumberOrNull(dailySummary?.protein.goal);
  const carbsConsumed = finiteNumberOrNull(dailySummary?.carbs.consumed);
  const carbsGoal = finiteNumberOrNull(dailySummary?.carbs.goal);
  const fatConsumed = finiteNumberOrNull(dailySummary?.fat.consumed);
  const fatGoal = finiteNumberOrNull(dailySummary?.fat.goal);

  // Today's water totals for the watch's Water page bottle — same
  // `dailySummary` object as the phone's own hydration gauge reads, so the
  // two never disagree.
  const waterConsumedMl = finiteNumberOrNull(dailySummary?.waterConsumed);
  const waterGoalMl = finiteNumberOrNull(dailySummary?.waterGoal);
  const stepGoal =
    dailySummary?.stepsGoal != null &&
    Number.isFinite(dailySummary.stepsGoal) &&
    dailySummary.stepsGoal > 0
      ? dailySummary.stepsGoal
      : DEFAULT_WATCH_STEP_GOAL;
  // The part of the total that came from logged food's water. Sent only when
  // food water counts toward intake (the same setting the phone's gauge
  // follows), so the watch shows the line only for people who opted in.
  const waterFromFoodMl = finiteNumberOrNull(
    watchWaterFromFoodMl(
      preferences?.add_food_water_to_intake,
      dailySummary?.waterFromFood
    )
  );
  // The app's globally configured display unit (independent of any one
  // container's own unit) — same source and fallback as the phone's own
  // hydration gauge (DashboardScreen).
  const waterDisplayUnit = preferences?.water_display_unit ?? null;

  // Configured containers, one square per entry on the watch. Long staleTime:
  // these change only when Adam edits them in Settings, and this rides
  // whatever's already cached rather than adding a fetch of its own if the
  // Dashboard's own container UI is mounted too.
  const { data: containers } = useQuery({
    queryKey: waterContainersQueryKey,
    queryFn: fetchWaterContainers,
    staleTime: Infinity,
    enabled: outboundActive,
  });

  // Today's individual logged drinks, for the watch's water log view. Keyed
  // on today's date and invalidated by every tap/delete below, so it tracks
  // the same truth the totals do.
  const { data: waterLogEntries, dataUpdatedAt: waterLogHookUpdatedAt } =
    useQuery({
      queryKey: waterIntakeLogQueryKey(summaryDate),
      queryFn: () => fetchWaterIntakeLog(summaryDate),
      enabled: outboundActive,
    });
  const waterLogRenderedUpdatedAt = waterLogHookUpdatedAt ?? 0;

  const timeFormat = preferences?.time_format ?? null;

  // Today's scheduled doses for the watch's Medications page. Same list and
  // entry queries the phone's own MedicationsCard reads (and invalidates on
  // every dose write), so the two never disagree about what is taken. Not
  // read while Medications is off in the app: the watch then gets null.
  const { data: activeMedications } = useQuery({
    queryKey: medicationsListQueryKey({ activeOnly: true }),
    queryFn: () => listMedications({ activeOnly: true }),
    enabled: outboundActive && !medicationsOff,
  });
  const {
    data: medicationEntries,
    dataUpdatedAt: medicationEntriesHookUpdatedAt,
  } = useQuery({
    queryKey: medicationEntriesQueryKey({
      fromDate: summaryDate,
      toDate: summaryDate,
    }),
    queryFn: () => listEntries({ fromDate: summaryDate, toDate: summaryDate }),
    enabled: outboundActive && !medicationsOff,
  });
  const medicationEntriesRenderedUpdatedAt =
    medicationEntriesHookUpdatedAt ?? 0;
  // Null until both queries have answered: an empty list is a real "nothing
  // scheduled today" and must not be mistaken for "not loaded yet". Null
  // while Medications is off too, whatever is still cached.
  // The timezone decides which slot a dose logged without one fills, so a change of it
  // must recompute the statuses the watch shows.
  const watchMedications = useMemo(
    () =>
      !medicationsOff && activeMedications && medicationEntries
        ? medicationsForWatch(
            activeMedications,
            medicationEntries,
            summaryDate,
            deviceTimezone,
            timeFormat
          )
        : null,
    [
      medicationsOff,
      activeMedications,
      medicationEntries,
      summaryDate,
      deviceTimezone,
      timeFormat,
    ]
  );

  // Memoized because `pushContext` below closes over it. A fresh array every
  // render would either churn the listener subscription that watches
  // pushContext's identity, or — if left out of the dep list — leave it
  // pushing a stale log. Keying the memo on the inputs the mapping actually
  // reads keeps the two honest.
  const watchWaterLog: WatchWaterLogPayload[] = useMemo(
    () =>
      (waterLogEntries ?? [])
        // Manual entries only, per the watch view's design: a synced record
        // (Apple Health and friends) has no container behind it, so there's no
        // honest name to bold and nothing the wearer would recognize as theirs
        // to delete.
        .filter((entry) => entry.source === 'manual' && entry.container_name)
        // Newest first. The endpoint already orders logged_at DESC, but the watch
        // view's whole premise is that the drink you just mis-tapped is the top
        // row — too load-bearing to leave resting on the server's ORDER BY.
        .slice()
        .sort(
          (a, b) =>
            new Date(b.logged_at).getTime() - new Date(a.logged_at).getTime()
        )
        .map((entry) => ({
          id: entry.id,
          name: entry.container_name ?? '',
          volumeMl: Number(entry.water_ml) || 0,
          time:
            formatTimeLabel(localHourMinute(entry.logged_at), timeFormat) ?? '',
        })),
    [waterLogEntries, timeFormat]
  );

  const watchContainers: WatchContainerPayload[] = useMemo(
    () =>
      (containers ?? []).flatMap((container) => {
        const rawVolumeMl = watchContainerServingVolumeMl(container);
        const servingVolumeMl = Number.isFinite(rawVolumeMl)
          ? Math.max(0, rawVolumeMl)
          : 0;

        return [
          {
            id: container.id,
            name: container.name,
            servingVolumeMl,
            unit: watchContainerDisplayUnit(container, waterDisplayUnit),
            isPrimary: Boolean(container.is_primary),
            isQuickAdd: Boolean(container.is_quick_add),
          },
        ];
      }),
    [containers, waterDisplayUnit]
  );

  // Bundled so the day check below is one decision rather than sixteen. The
  // memo also keeps `pushContext`'s identity stable across renders that changed
  // nothing it reads.
  // The Goals page's rows, from the same summary the macro figures above read.
  // Memoized so an identical refetch doesn't give `pushContext` a new identity.
  const goalNutrients = useMemo(() => {
    if (!dailySummary) return null;
    const customUnits = new Map(
      customNutrients.map((def) => [def.name, def.unit || 'g'])
    );
    return buildWatchGoalNutrients(
      dailySummary,
      shownInOrder(watchNutrientOrder, shownWatchNutrients),
      customUnits,
      t
    );
  }, [
    dailySummary,
    customNutrients,
    watchNutrientOrder,
    shownWatchNutrients,
    t,
  ]);

  const { wakeUp: mainSleep, naps: sleepNaps } = useSleepDay(summaryDate, {
    enabled: outboundActive,
  });
  const profileTimezone = preferences?.timezone ?? null;
  const watchSleep: WatchSleepSnapshotPayload | null = useMemo(() => {
    if (!mainSleep && sleepNaps.length === 0) return null;
    const roundOrNull = (value: number | null | undefined): number | null => {
      const finite = finiteNumberOrNull(value);
      return finite != null ? Math.round(finite) : null;
    };
    const napSeconds = sleepNaps.reduce(
      (sum, nap) =>
        sum + Math.max(0, finiteNumberOr(nap.time_asleep_in_seconds, 0)),
      0
    );
    const mainAsleepSeconds = mainSleep
      ? Math.max(0, finiteNumberOr(mainSleep.time_asleep_in_seconds, 0))
      : 0;
    // An unstaged night's 0 deep, REM and light are not sent as measurements.
    const staged =
      mainSleep != null &&
      hasMeasuredSleepStages({
        deep_sleep_seconds: finiteNumberOrNull(mainSleep.deep_sleep_seconds),
        light_sleep_seconds: finiteNumberOrNull(mainSleep.light_sleep_seconds),
        rem_sleep_seconds: finiteNumberOrNull(mainSleep.rem_sleep_seconds),
      });
    const mainInBedSeconds = mainSleep
      ? Math.max(
          0,
          finiteNumberOr(
            mainSleep.duration_in_seconds ?? mainSleep.time_asleep_in_seconds,
            0
          )
        )
      : 0;
    const zone = mainSleep
      ? resolveSleepZone(mainSleep, profileTimezone)
      : null;
    const bedtime = mainSleep
      ? formatClockTime(mainSleep.bedtime, timeFormat, zone)
      : '';
    const wakeTime = mainSleep
      ? formatClockTime(mainSleep.wake_time, timeFormat, zone)
      : '';
    return {
      day: summaryDate,
      totalSeconds: Math.round(mainAsleepSeconds + napSeconds),
      timeInBedSeconds: Math.round(mainInBedSeconds),
      sleepScore: mainSleep ? roundOrNull(sleepScoreOf(mainSleep)) : null,
      bedtime: bedtime === '—' ? '' : bedtime,
      wakeTime: wakeTime === '—' ? '' : wakeTime,
      deepSeconds: staged ? roundOrNull(mainSleep?.deep_sleep_seconds) : null,
      remSeconds: staged ? roundOrNull(mainSleep?.rem_sleep_seconds) : null,
      lightSeconds: staged ? roundOrNull(mainSleep?.light_sleep_seconds) : null,
      awakeSeconds: roundOrNull(mainSleep?.awake_sleep_seconds),
      restingHeartRate: roundOrNull(mainSleep?.resting_heart_rate),
      hrvMs: roundOrNull(mainSleep?.avg_overnight_hrv),
      spo2: roundOrNull(mainSleep?.average_spo2_value),
      napCount: sleepNaps.length,
      napSeconds: Math.round(napSeconds),
    };
  }, [mainSleep, sleepNaps, profileTimezone, timeFormat, summaryDate]);

  const watchExerciseSummary: WatchExerciseSummaryPayload | null =
    useMemo(() => {
      if (!dailySummary) return null;
      const loggedSessions = dailySummary.exerciseEntries.flatMap((entry) => {
        if (
          entry.type !== 'preset' &&
          (entry.name ?? entry.exercise_snapshot?.name) === 'Active Calories'
        ) {
          return [];
        }
        const summary = getWorkoutSummary(entry, t);
        return [
          {
            name: summary.name,
            durationMinutes: Math.round(
              finiteNumberOr(Number(summary.duration), 0)
            ),
            calories: Math.round(
              finiteNumberOr(Number(getSessionCalories(entry)), 0)
            ),
          },
        ];
      });
      return {
        day: summaryDate,
        minutes: Math.round(finiteNumberOr(dailySummary.exerciseMinutes, 0)),
        minutesGoal: Math.round(
          finiteNumberOr(dailySummary.exerciseMinutesGoal, 0)
        ),
        calories: Math.round(
          finiteNumberOr(dailySummary.otherExerciseCalories, 0)
        ),
        caloriesGoal: Math.round(
          finiteNumberOr(dailySummary.exerciseCaloriesGoal, 0)
        ),
        sessionCount: loggedSessions.length,
        sessions: loggedSessions.slice(0, 3),
      };
    }, [dailySummary, summaryDate, t]);

  const figuresForSummaryDate = useMemo(
    () => ({
      calorieGoalProgress,
      proteinGoalProgress,
      carbsGoalProgress,
      fatGoalProgress,
      caloriesConsumed,
      caloriesBurned,
      caloriesRemaining,
      proteinConsumed,
      proteinGoal,
      carbsConsumed,
      carbsGoal,
      fatConsumed,
      fatGoal,
      waterConsumedMl,
      waterFromFoodMl,
      waterLog: watchWaterLog,
      medications: watchMedications,
      goalNutrients,
      sleep: watchSleep,
      exerciseSummary: watchExerciseSummary,
    }),
    [
      calorieGoalProgress,
      proteinGoalProgress,
      carbsGoalProgress,
      fatGoalProgress,
      caloriesConsumed,
      caloriesBurned,
      caloriesRemaining,
      proteinConsumed,
      proteinGoal,
      carbsConsumed,
      carbsGoal,
      fatConsumed,
      fatGoal,
      waterConsumedMl,
      waterFromFoodMl,
      watchWaterLog,
      watchMedications,
      goalNutrients,
      watchSleep,
      watchExerciseSummary,
    ]
  );

  /**
   * Writes the ack bookkeeping to disk, and is awaited by every caller.
   *
   * Only outcomes we actually know are stored. `handledWaterClientIdsRef` also
   * holds reservations for writes still in flight, and those are filtered out
   * here rather than merely not being persisted at their own call site — a
   * concurrent tap completing would otherwise snapshot someone else's
   * reservation onto disk. A reservation outlives the attempt that made it, so
   * restoring one would leave an id reserved, in neither the acked nor the
   * failed list, with nothing alive to resolve it: every resend suppressed and
   * the tap `.queued` until midnight.
   *
   * Awaited rather than fired and forgotten because ordering still matters for
   * what does get stored: an ack the watch has been told about but that isn't
   * on disk is an ack that vanishes if the app restarts before the watch
   * applies it.
   *
   * A failure is logged and swallowed rather than thrown. The in-memory sets are
   * already updated, so dedupe still holds for this session; only the
   * across-restart guarantee is lost. Refusing to log the wearer's water because
   * AsyncStorage hiccuped would trade a rare duplicate for a certain lost drink,
   * which is the worse of the two.
   */
  const persistAckState = useCallback(async (): Promise<void> => {
    const acked = new Set(ackedClientIdsRef.current);
    const directAcks: StoredDirectAck[] = [...directAcksRef.current.values()]
      .slice(-20)
      .map(({ clientId, ownerId, domain, day }) => ({
        clientId,
        ownerId,
        domain,
        day,
      }));
    const cancelledWaterTaps: { ownerId: string; clientId: string }[] = [];
    for (const [ownerId, ids] of cancelledWaterTapIdsRef.current.entries()) {
      for (const clientId of ids) {
        cancelledWaterTaps.push({ ownerId, clientId });
      }
    }
    const trimmedCancelledWaterTaps = cancelledWaterTaps.slice(-100);
    const createdWaterEntries: {
      ownerId: string;
      clientId: string;
      entryId: string;
    }[] = [];
    for (const [
      ownerId,
      entries,
    ] of createdWaterEntryIdByTapRef.current.entries()) {
      for (const [clientId, entryId] of entries.entries()) {
        createdWaterEntries.push({ ownerId, clientId, entryId });
      }
    }
    const trimmedCreatedWaterEntries = createdWaterEntries.slice(-100);
    const uncertainWaterWrites: {
      ownerId: string;
      clientId: string;
      entryDate: string;
    }[] = [];
    for (const [
      ownerId,
      entries,
    ] of uncertainWaterWritesRef.current.entries()) {
      for (const [clientId, entryDate] of entries.entries()) {
        uncertainWaterWrites.push({ ownerId, clientId, entryDate });
      }
    }
    const trimmedUncertainWaterWrites = uncertainWaterWrites.slice(-100);
    const stored: StoredAckState = {
      // Check-in ids are only ever added after a successful upsert, so unlike
      // the water set they hold no reservations. Restoring them stops a resent
      // check-in from re-running the upsert after a restart and overwriting a
      // newer weight the wearer has since entered on the phone.
      handledClientIds: [...handledClientIdsRef.current]
        .filter((id) => acked.has(id))
        .slice(-STORED_HANDLED_ID_LIMIT),
      handledWaterClientIds: [...handledWaterClientIdsRef.current]
        .filter((id) => acked.has(id))
        .slice(-STORED_HANDLED_ID_LIMIT),
      ackedClientIds: ackedClientIdsRef.current,
      failedClientIds: failedClientIdsRef.current,
      ...(directAcks.length > 0 ? { directAcks } : {}),
      ...(trimmedCancelledWaterTaps.length > 0
        ? { cancelledWaterTaps: trimmedCancelledWaterTaps }
        : {}),
      ...(trimmedCreatedWaterEntries.length > 0
        ? { createdWaterEntries: trimmedCreatedWaterEntries }
        : {}),
      ...(trimmedUncertainWaterWrites.length > 0
        ? { uncertainWaterWrites: trimmedUncertainWaterWrites }
        : {}),
    };
    try {
      await AsyncStorage.setItem(ACK_STATE_STORAGE_KEY, JSON.stringify(stored));
    } catch (error) {
      void addLog(
        `Watch ack state failed to persist: ${String(error)}`,
        'WARNING'
      );
    }
  }, []);

  const pushContext = useCallback(async (): Promise<void> => {
    if (!WatchConnectivity || !outboundActiveRef.current) return;
    // Claimed before the first await, checked again before publishing: this
    // is a latest-only guard, so an older push that finishes late is dropped
    // rather than overwriting a newer one.
    //
    // Overlap is normal here — a reachability change, a context request, a
    // foreground and a data change can all land within a second — and the
    // day-scoped figures come from the closure each call was built with. So a
    // push started before a meal was logged, but finishing after the push that
    // carried it, would put the pre-meal numbers back. `updateApplicationContext`
    // keeps only the last value written, which makes late-and-stale the one
    // ordering that sticks.
    const generation = ++pushGenerationRef.current;
    // Also before the first await: an account clear (sign-out, re-sign-in,
    // server switch) that runs while this fetches bumps it, and the Garmin
    // sync then drops this push's figures. The generation above cannot tell,
    // and signing in again to the same server keeps the active-config check
    // below passing.
    const garminEpoch = garminAccountEpoch();
    // Snapshot ack lists before any await so an older in-flight push built with
    // pre-refetch totals can never pick up a newly recorded direct ack; direct
    // acks are only mixed in below if this rendered snapshot qualifies for the
    // active owner and meets each entry's freshness gate.
    const ackedClientIdsSnapshot = ackedClientIdsRef.current.slice(-20);
    const directAcksSnapshot = [...directAcksRef.current.values()];
    const failedClientIdsSnapshot = failedClientIdsRef.current.slice(-20);
    try {
      const workoutServerId = await syncWatchServerCredentials();
      const today = getTodayDate();
      const startDate = addDays(today, -(HISTORY_DAYS - 1));
      const range = await fetchMeasurementsRange(startDate, today);
      const rangeFetchedAt = Date.now();
      const resolvedPushOwner = workoutServerId ?? '';
      const qualifiedDirectEntries = directAcksSnapshot.filter((entry) => {
        if (entry.ownerId !== '' && entry.ownerId !== resolvedPushOwner) {
          return false;
        }
        if (directAckFlushVersion < entry.minFlushVersion) {
          return false;
        }
        switch (entry.domain) {
          case 'water': {
            if (summaryDate !== today || summaryDate !== entry.day) {
              return false;
            }
            if (entry.requiresCurrentSessionFetch) {
              return (
                dailySummary !== undefined &&
                dailySummaryRenderedUpdatedAt > 0 &&
                waterLogEntries !== undefined &&
                waterLogRenderedUpdatedAt > 0
              );
            }
            return (
              dailySummaryRenderedUpdatedAt >= entry.dailySummaryUpdatedAt &&
              waterLogRenderedUpdatedAt >= entry.waterLogUpdatedAt
            );
          }
          case 'fasting': {
            // While Fasting is off the push carries no fast, so it cannot
            // confirm a fast the watch wrote; the ack waits until it is on.
            if (fastingOff || watchFast === undefined) {
              return false;
            }
            if (entry.requiresCurrentSessionFetch) {
              return fastRenderedUpdatedAt > 0;
            }
            return fastRenderedUpdatedAt >= entry.fastUpdatedAt;
          }
          case 'medications': {
            if (
              summaryDate !== today ||
              summaryDate !== entry.day ||
              medicationsOff ||
              watchMedications === null
            ) {
              return false;
            }
            if (entry.requiresCurrentSessionFetch) {
              return medicationEntriesRenderedUpdatedAt > 0;
            }
            return (
              medicationEntriesRenderedUpdatedAt >= entry.medicationsUpdatedAt
            );
          }
          case 'checkIn': {
            if (entry.requiresCurrentSessionFetch) {
              return rangeFetchedAt > 0;
            }
            return rangeFetchedAt >= entry.measurementsUpdatedAt;
          }
        }
      });
      const publishedDirectIds = new Set<string>();
      for (const entry of qualifiedDirectEntries) {
        if (entry.publishedInCurrentSession) {
          publishedDirectIds.add(entry.clientId);
        }
      }
      const ackedClientIdsForContext = mergeWatchAckedClientIds(
        ackedClientIdsSnapshot,
        qualifiedDirectEntries.map((entry) => entry.clientId),
        20,
        10,
        publishedDirectIds
      );

      // The API returns DESC by updated_at, so the first row seen for a date is
      // the most recent one for that date.
      const byDay = new Map<
        string,
        {
          weight?: number | null;
          bodyFat?: number | null;
          steps?: number | null;
        }
      >();
      for (const entry of range) {
        if (byDay.has(entry.entry_date)) continue;
        byDay.set(entry.entry_date, {
          weight: entry.weight,
          bodyFat: entry.body_fat_percentage,
          steps: entry.steps,
        });
      }

      const {
        history,
        bodyFatHistory,
        todayWeightKg,
        todayBodyFatPercentage,
        lastWeightKg,
        lastBodyFatPercentage,
        lastBodyFatDate,
        lastEntryDate,
      } = resolveWatchBodyMetrics(byDay, today, HISTORY_DAYS);

      const todayRow = byDay.get(today);

      // The one check that stops a stale payload from impersonating a fresh
      // one. `today` is read at call time; every figure below was read when
      // this hook last rendered, which — with the app resident overnight — can
      // be yesterday. When they disagree, the day-scoped values are dropped
      // wholesale. `catchUpToToday()` in the handlers then re-renders onto the
      // new day, react-query fetches it, and the effect below pushes again with
      // real numbers a moment later.
      //
      // Seed weight, history and containers are deliberately NOT gated: none of
      // them expires at midnight, and a watch that loses its containers because
      // the phone woke up on a new day is the bug we fixed once already.
      const figures =
        summaryDate === today ? figuresForSummaryDate : NO_FIGURES_FOR_TODAY;

      const recording = await getRecordingPreferences();
      const context: WatchContextPayload = {
        // Keeps consecutive pushes distinct — see the field's own comment.
        // Without it an unchanged day pushes an identical dictionary, which
        // WatchConnectivity silently declines to redeliver.
        pushedAt: Date.now(),
        today,
        todayWeightKg,
        todayBodyFatPercentage,
        lastWeightKg,
        lastBodyFatPercentage,
        lastBodyFatDate,
        lastEntryDate,
        history,
        bodyFatHistory,
        ackedClientIds: ackedClientIdsForContext,
        failedClientIds: failedClientIdsSnapshot,
        weightUnit,
        distanceUnit,
        energyUnit,
        containers: watchContainers,
        // Goal and display unit ride outside the day gate: the watch treats
        // both as account configuration and carries them forward, which is
        // what lets a phone-free morning still draw a tap against a scale.
        waterGoalMl,
        waterDisplayUnit,
        ...(timeFormat ? { timeFormat } : {}),
        hapticsEnabled,
        restAlertsEnabled,
        doubleTapEnabled: watchDoubleTapEnabled,
        rpeEnabled: watchRpeEnabled,
        setScreenMetrics: watchSetScreenMetrics,
        upNextPage: watchUpNextPage,
        largerText: watchLargerText,
        newWorkout: watchNewWorkout,
        workoutCountdown: watchWorkoutCountdown,
        holdCountdown: watchHoldCountdown,
        workoutTopLine: watchWorkoutTopLine,
        // This build handles a skipped dose from the watch.
        medicationSkip: true,
        // ... and "do this exercise now" from the workout pages.
        exerciseDoNow: true,
        runVoiceCues: recording.audioCues,
        appLanguage: getAppLocale(),
        runAutoPause: recording.autoPause,
        runCheckInMinutes: finiteNumberOrNull(recording.checkInMinutes),
        ...(recording.heartRateBand &&
        Number.isFinite(recording.heartRateBand.minBpm) &&
        Number.isFinite(recording.heartRateBand.maxBpm)
          ? {
              runHeartRateMinBpm: recording.heartRateBand.minBpm,
              runHeartRateMaxBpm: recording.heartRateBand.maxBpm,
            }
          : {}),
        ...(recording.paceBand &&
        Number.isFinite(recording.paceBand.minSecondsPerKm) &&
        Number.isFinite(recording.paceBand.maxSecondsPerKm)
          ? {
              runPaceMinSecondsPerKm: recording.paceBand.minSecondsPerKm,
              runPaceMaxSecondsPerKm: recording.paceBand.maxSecondsPerKm,
            }
          : {}),
        runPlans,
        ...(heartRateZoneFloors ? { heartRateZoneFloors } : {}),
        ...(indoorDistanceScale ? { indoorDistanceScale } : {}),
        startableWorkouts,
        suggestedExercises,
        // Built for `summaryDate`; a push that has crossed midnight before the
        // hook re-rendered must not carry yesterday's plan.
        scheduledWorkouts: today === summaryDate ? scheduledWorkouts : [],
        workoutServerId,
        // `fast: null` (not fasting) is stripped before it reaches the watch,
        // so the answer "the server has replied" travels as its own flag.
        // While Fasting is off it is always null: the phone knows the watch
        // should show none.
        ...(watchFast !== undefined
          ? { fast: watchFast, fastKnown: true }
          : {}),
        steps:
          todayRow?.steps != null &&
          Number.isFinite(todayRow.steps) &&
          todayRow.steps >= 0
            ? { day: today, count: Math.round(todayRow.steps) }
            : null,
        stepGoal,
        pageOrder: resolveKeyOrder(watchPageOrder, WATCH_PAGE_KEYS),
        ...(watchHiddenPages !== undefined && watchFeaturesOff !== undefined
          ? { hiddenPages: watchHiddenPages, offFeatures: watchFeaturesOff }
          : {}),
        setInputStyle:
          Platform.OS === 'android' ? wearSetInputStyle : watchSetInputStyle,
        holdAtZero: focusHoldAtZero,
        ...figures,
      };

      // Superseded while the fetch above was in flight — a newer push has
      // already sent, or is about to, from fresher state than this one holds.
      // Or the account changed since the render these figures come from: a
      // watch request can still reach this callback while the identity change
      // runs (before the bridge renders again), and its figures, though read
      // now under the new account's server id and Garmin epoch, are the
      // previous account's. The generation counts identity changes, so a new
      // sign-in to the same server is caught too.
      if (
        !outboundActiveRef.current ||
        generation !== pushGenerationRef.current ||
        accountGeneration() !== currentAccountGeneration
      )
        return;
      if ((await getActiveServerConfigId()) !== workoutServerId) return;
      if (
        !outboundActiveRef.current ||
        generation !== pushGenerationRef.current ||
        accountGeneration() !== currentAccountGeneration
      )
        return;

      const contextSent = await sendContextToWatches(
        context,
        // Garmin gets nothing until today's summary has loaded: its calorie
        // figures are all missing before that (and blanked for a push that
        // crossed midnight before this hook caught up), and a snapshot
        // without them (no day) would replace the watch's Goals and the
        // cached copy.
        dailySummary === undefined || summaryDate !== today
          ? null
          : garminEpoch,
        watchOutboundRef.current
      );

      // Mark qualified direct acks as published in this session while keeping
      // their provenance in `directAcksRef` (never downgrading into plain
      // `ackedClientIdsRef`) so restarts always re-validate freshness and
      // account switches can always clear them cleanly.
      // Only once the context carrying them reached the watch: after a failed
      // send they wait for the next push, as they did when the send threw.
      if (
        contextSent &&
        qualifiedDirectEntries.length > 0 &&
        (await getActiveServerConfigId()) === workoutServerId
      ) {
        const includedAckedIds = new Set(ackedClientIdsForContext);
        let stateChanged = false;
        for (const entry of qualifiedDirectEntries) {
          if (!includedAckedIds.has(entry.clientId)) continue;
          const current = directAcksRef.current.get(entry.clientId);
          if (current !== entry) continue;
          if (
            !current.publishedInCurrentSession ||
            current.requiresCurrentSessionFetch
          ) {
            current.publishedInCurrentSession = true;
            current.requiresCurrentSessionFetch = false;
            stateChanged = true;
          }
        }
        if (stateChanged) {
          await persistAckState();
        }
      }
    } catch (error) {
      // A failed push is recoverable: the watch keeps its cached context and asks
      // again next time it becomes reachable.
      addLog(`Watch context push failed: ${String(error)}`, 'WARNING');
    }
    // Everything read above is a dep, so logging food, drinking water or
    // flipping the phone's unit setting all give `pushContext` a new identity —
    // which the push effect below watches, so the watch hears about the change
    // within a render rather than waiting for its next request. All four
    // aggregates are memoized, so an identical refetch doesn't cause a push.
  }, [
    weightUnit,
    distanceUnit,
    energyUnit,
    hapticsEnabled,
    restAlertsEnabled,
    watchDoubleTapEnabled,
    watchRpeEnabled,
    watchSetScreenMetrics,
    watchUpNextPage,
    watchLargerText,
    watchNewWorkout,
    watchWorkoutCountdown,
    watchHoldCountdown,
    watchWorkoutTopLine,
    runPlans,
    heartRateZoneFloors,
    indoorDistanceScale,
    startableWorkouts,
    suggestedExercises,
    scheduledWorkouts,
    waterGoalMl,
    stepGoal,
    waterDisplayUnit,
    timeFormat,
    watchPageOrder,
    watchHiddenPages,
    watchFeaturesOff,
    watchSetInputStyle,
    wearSetInputStyle,
    focusHoldAtZero,
    summaryDate,
    figuresForSummaryDate,
    watchContainers,
    watchFast,
    fastingOff,
    watchMedications,
    medicationsOff,
    dailySummary,
    waterLogEntries,
    directAckFlushVersion,
    dailySummaryRenderedUpdatedAt,
    waterLogRenderedUpdatedAt,
    fastRenderedUpdatedAt,
    medicationEntriesRenderedUpdatedAt,
    persistAckState,
    currentAccountGeneration,
  ]);

  /**
   * The newest `pushContext`, for the write handlers below.
   *
   * They each finish by pushing, and that push has to carry the result of the
   * write they just did. Calling the `pushContext` they closed over sends the
   * state from before it — so a delete, say, was confirmed to the watch by
   * re-sending the log with the deleted row still in it.
   */
  const pushContextRef = useRef(pushContext);
  useEffect(() => {
    pushContextRef.current = pushContext;
  });
  // The Voice cues switch lives on the Record screen, outside this hook's
  // dependencies, so tell the watch when it flips.
  useEffect(
    () =>
      onRecordingPreferenceChange(() => {
        if (outboundActiveRef.current) void pushContextRef.current();
      }),
    []
  );

  const ensureAckStateHydrated = useCallback((): Promise<void> => {
    ackStateHydrationRef.current ??= (async () => {
      try {
        const raw = await AsyncStorage.getItem(ACK_STATE_STORAGE_KEY);
        if (!raw) return;
        const stored = JSON.parse(raw) as StoredAckState;
        // Merged rather than assigned. A transfer can be handled while this read
        // is still in flight, and an id recorded by that handler must not be
        // dropped on the floor by a snapshot taken before it existed.
        for (const id of stored.handledClientIds ?? []) {
          handledClientIdsRef.current.add(id);
        }
        for (const id of stored.handledWaterClientIds ?? []) {
          handledWaterClientIdsRef.current.add(id);
        }
        ackedClientIdsRef.current = [
          ...new Set([
            ...(stored.ackedClientIds ?? []),
            ...ackedClientIdsRef.current,
          ]),
        ].slice(-20);
        failedClientIdsRef.current = [
          ...new Set([
            ...(stored.failedClientIds ?? []),
            ...failedClientIdsRef.current,
          ]),
        ].slice(-20);
        const today = getTodayDate();
        const storedDirects = [
          ...(stored.directAcks ?? []),
          ...(stored.pendingDirectAcks ?? []),
        ];
        for (const rec of storedDirects) {
          if (
            !rec?.clientId ||
            !isDirectAckDomain(rec.domain) ||
            directAcksRef.current.has(rec.clientId)
          ) {
            continue;
          }
          if (
            (rec.domain === 'water' || rec.domain === 'medications') &&
            rec.day !== today
          ) {
            continue;
          }
          directAcksRef.current.set(rec.clientId, {
            clientId: rec.clientId,
            ownerId: rec.ownerId ?? '',
            domain: rec.domain,
            day: rec.day ?? today,
            dailySummaryUpdatedAt: 0,
            waterLogUpdatedAt: 0,
            fastUpdatedAt: 0,
            medicationsUpdatedAt: 0,
            measurementsUpdatedAt: 0,
            minFlushVersion: 0,
            requiresCurrentSessionFetch: true,
            publishedInCurrentSession: false,
          });
        }
        for (const rec of stored.cancelledWaterTaps ?? []) {
          const clientId = rec?.clientId?.trim() ?? '';
          if (!clientId) continue;
          const ownerId = rec.ownerId?.trim() ?? '';
          let set = cancelledWaterTapIdsRef.current.get(ownerId);
          if (!set) {
            set = new Set<string>();
            cancelledWaterTapIdsRef.current.set(ownerId, set);
          }
          set.add(clientId);
          while (set.size > 100) {
            const oldest = set.values().next().value;
            if (oldest === undefined) break;
            set.delete(oldest);
          }
        }
        for (const rec of stored.createdWaterEntries ?? []) {
          const clientId = rec?.clientId?.trim() ?? '';
          const entryId = rec?.entryId?.trim() ?? '';
          if (!clientId || !entryId) continue;
          const ownerId = rec.ownerId?.trim() ?? '';
          let map = createdWaterEntryIdByTapRef.current.get(ownerId);
          if (!map) {
            map = new Map<string, string>();
            createdWaterEntryIdByTapRef.current.set(ownerId, map);
          }
          if (!map.has(clientId)) {
            map.set(clientId, entryId);
          }
          while (map.size > 100) {
            const oldest = map.keys().next().value;
            if (oldest === undefined) break;
            map.delete(oldest);
          }
        }
        for (const rec of stored.uncertainWaterWrites ?? []) {
          const clientId = rec?.clientId?.trim() ?? '';
          const entryDate = rec?.entryDate?.trim() ?? '';
          if (!clientId || !entryDate) continue;
          const ownerId = rec.ownerId?.trim() ?? '';
          let map = uncertainWaterWritesRef.current.get(ownerId);
          if (!map) {
            map = new Map<string, string>();
            uncertainWaterWritesRef.current.set(ownerId, map);
          }
          if (!map.has(clientId)) {
            map.set(clientId, entryDate);
          }
          while (map.size > 100) {
            const oldest = map.keys().next().value;
            if (oldest === undefined) break;
            map.delete(oldest);
          }
        }
      } catch (error) {
        // A corrupt or unreadable store leaves the refs as they are: dedupe is
        // then only as good as this session, which is where it started.
        void addLog(
          `Watch ack state failed to load: ${String(error)}`,
          'WARNING'
        );
      }
    })();
    return ackStateHydrationRef.current;
  }, []);

  useEffect(() => {
    if (previousAccountGenerationRef.current === currentAccountGeneration) {
      return;
    }
    previousAccountGenerationRef.current = currentAccountGeneration;
    pushGenerationRef.current += 1;
    directAcksRef.current.clear();
    cancelledWaterTapIdsRef.current.clear();
    createdWaterEntryIdByTapRef.current.clear();
    uncertainWaterWritesRef.current.clear();
    void ensureAckStateHydrated().then(async () => {
      directAcksRef.current.clear();
      cancelledWaterTapIdsRef.current.clear();
      createdWaterEntryIdByTapRef.current.clear();
      uncertainWaterWritesRef.current.clear();
      await persistAckState();
    });
  }, [currentAccountGeneration, ensureAckStateHydrated, persistAckState]);

  useEffect(() => {
    if (!enabled || !WatchConnectivity || !WatchConnectivity.isSupported()) {
      return;
    }
    let active = true;
    void ensureAckStateHydrated().then(() => {
      if (
        active &&
        (directAcksRef.current.size > 0 ||
          ackedClientIdsRef.current.length > 0) &&
        AppState.currentState === 'active'
      ) {
        const nextFlush = nextDirectAckFlushVersionRef.current + 1;
        nextDirectAckFlushVersionRef.current = nextFlush;
        setDirectAckFlushVersion(nextFlush);
      }
    });
    return () => {
      active = false;
    };
  }, [enabled, ensureAckStateHydrated]);

  const handleCheckIn = useCallback(
    async (payload: WatchCheckInPayload): Promise<void> => {
      if (!WatchConnectivity) return;
      if (!(await isPayloadForActiveServer(payload))) return;
      await ensureAckStateHydrated();
      if (
        payload.clientId &&
        handledClientIdsRef.current.has(payload.clientId)
      ) {
        // Already written; re-ack so the watch can clear it and move on.
        await WatchConnectivity.sendAck(payload.clientId, true);
        return;
      }

      try {
        const saved: CheckInMeasurement = await upsertCheckIn({
          entryDate: payload.entryDate,
          weight: payload.weightKg,
          // Skipped body fat must be OMITTED, not null: the endpoint upserts by
          // date, so null would wipe an existing reading for the day.
          ...(payload.bodyFatPercentage != null
            ? { bodyFatPercentage: payload.bodyFatPercentage }
            : {}),
        });

        handledClientIdsRef.current.add(payload.clientId);
        ackedClientIdsRef.current = [
          ...ackedClientIdsRef.current,
          payload.clientId,
        ].slice(-20);
        await persistAckState();

        queryClient.setQueryData<CheckInMeasurement>(
          measurementsQueryKey(payload.entryDate),
          saved
        );
        queryClient.invalidateQueries({
          queryKey: measurementsRangeQueryKey(
            addDays(getTodayDate(), -(HISTORY_DAYS - 1)),
            getTodayDate()
          ),
        });
        refreshHealthSyncCache(queryClient);

        addLog(
          `Watch check-in saved for ${payload.entryDate}: ${payload.weightKg} kg`,
          'INFO'
        );
        await WatchConnectivity.sendAck(payload.clientId, true);
        await pushContextRef.current();
      } catch (error) {
        addLog(`Watch check-in failed to save: ${String(error)}`, 'ERROR');
        if (isPermanentWatchClientRejection(error)) {
          await WatchConnectivity.sendAck(payload.clientId, false);
        }
      }
    },
    [ensureAckStateHydrated, persistAckState]
  );

  /**
   * A container tap captured on the watch. Unlike `handleCheckIn`, this has no
   * ack path back to the watch: the watch's own bottle fill is already
   * showing an optimistic bump the instant it sent this, and the fresh
   * `waterConsumedMl` in the next `pushContext` below is confirmation enough.
   * A failed write here simply never shows up in that push, and the watch's
   * bump quietly settles back on its own short timeout — see
   * `WatchSessionManager.sendWaterTap`.
   */
  const markWaterTapCancelled = useCallback(
    (ownerKey: string, clientId: string) => {
      if (!clientId) return;
      let set = cancelledWaterTapIdsRef.current.get(ownerKey);
      if (!set) {
        set = new Set<string>();
        cancelledWaterTapIdsRef.current.set(ownerKey, set);
      }
      set.delete(clientId);
      set.add(clientId);
      while (set.size > 100) {
        const oldest = set.values().next().value;
        if (oldest === undefined) break;
        set.delete(oldest);
      }
    },
    []
  );

  const isWaterTapCancelled = useCallback(
    (ownerKey: string, clientId: string): boolean => {
      if (!clientId) return false;
      return (
        cancelledWaterTapIdsRef.current.get(ownerKey)?.has(clientId) ?? false
      );
    },
    []
  );

  const recordUncertainWaterWrite = useCallback(
    (ownerKey: string, clientId: string, entryDate: string) => {
      if (!clientId || !entryDate) return;
      let map = uncertainWaterWritesRef.current.get(ownerKey);
      if (!map) {
        map = new Map<string, string>();
        uncertainWaterWritesRef.current.set(ownerKey, map);
      }
      map.delete(clientId);
      map.set(clientId, entryDate);
      while (map.size > 100) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
    },
    []
  );

  const peekUncertainWaterWriteDate = useCallback(
    (ownerKey: string, clientId: string): string | undefined => {
      if (!clientId) return undefined;
      return uncertainWaterWritesRef.current.get(ownerKey)?.get(clientId);
    },
    []
  );

  const consumeUncertainWaterWrite = useCallback(
    (ownerKey: string, clientId: string): string | undefined => {
      if (!clientId) return undefined;
      const map = uncertainWaterWritesRef.current.get(ownerKey);
      if (!map) return undefined;
      const val = map.get(clientId);
      if (val !== undefined) {
        map.delete(clientId);
      }
      return val;
    },
    []
  );

  const recordCreatedWaterEntryId = useCallback(
    (ownerKey: string, clientId: string, entryId: string) => {
      if (!clientId || !entryId) return;
      let map = createdWaterEntryIdByTapRef.current.get(ownerKey);
      if (!map) {
        map = new Map<string, string>();
        createdWaterEntryIdByTapRef.current.set(ownerKey, map);
      }
      map.delete(clientId);
      map.set(clientId, entryId);
      while (map.size > 100) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
    },
    []
  );

  const peekCreatedWaterEntryId = useCallback(
    (ownerKey: string, clientId: string): string | undefined => {
      if (!clientId) return undefined;
      return createdWaterEntryIdByTapRef.current.get(ownerKey)?.get(clientId);
    },
    []
  );

  const consumeCreatedWaterEntryId = useCallback(
    (ownerKey: string, clientId: string): string | undefined => {
      if (!clientId) return undefined;
      const map = createdWaterEntryIdByTapRef.current.get(ownerKey);
      if (!map) return undefined;
      const entryId = map.get(clientId);
      if (entryId !== undefined) {
        map.delete(clientId);
      }
      return entryId;
    },
    []
  );

  const advanceWaterRefreshSeq = useCallback(
    (ownerKey: string, day: string) => {
      if (!day) return;
      const seqKey = `${ownerKey}::${day}`;
      waterRefreshSeqRef.current.set(
        seqKey,
        (waterRefreshSeqRef.current.get(seqKey) ?? 0) + 1
      );
    },
    []
  );

  const reconcileCancelledQueuedWaterTap = useCallback(
    async (
      ownerKey: string,
      clientId: string,
      entryDate: string,
      replayKey: string
    ): Promise<'settled' | 'pending'> => {
      if (!WatchConnectivity) return 'pending';
      if (
        !(await isPayloadForActiveServer({ ownerId: ownerKey || undefined }))
      ) {
        return 'pending';
      }
      let resolvedEntryDate = entryDate;
      if (!resolvedEntryDate) {
        const lookedUpDate = await getQueuedWaterDrinkEntryDate(
          replayKey,
          ownerKey || undefined
        );
        if (lookedUpDate === 'unreadable') {
          return 'pending';
        }
        resolvedEntryDate = lookedUpDate || '';
      }
      if (!entryDate && resolvedEntryDate) {
        recordCreatedWaterEntryId(
          ownerKey,
          clientId,
          `${QUEUED_WATER_OUTBOX_PREFIX}${resolvedEntryDate}|${replayKey}`
        );
        await persistAckState();
      }
      const cancelResult = await cancelQueuedWaterDrink(
        replayKey,
        ownerKey || undefined
      );
      if (cancelResult === 'unreadable') {
        return 'pending';
      }
      let cancelAckOutcome: boolean | null = null;
      if (cancelResult === 'cancelled') {
        consumeCreatedWaterEntryId(ownerKey, clientId);
        cancelAckOutcome = true;
      } else {
        if (cancelResult === 'uploading') {
          const outboxStatus = await getQueuedWaterDrinkStatus(
            replayKey,
            ownerKey || undefined
          );
          if (outboxStatus === 'unreadable' || outboxStatus === 'active') {
            return 'pending';
          }
          if (outboxStatus === 'failed') {
            consumeCreatedWaterEntryId(ownerKey, clientId);
            cancelAckOutcome = false;
          }
        }
        if (cancelAckOutcome === null) {
          if (!resolvedEntryDate) {
            return 'pending';
          }
          const targetServerConfig = await resolveWatchServerConfig(
            ownerKey || undefined
          );
          if (!targetServerConfig) {
            return 'pending';
          }
          let matchingEntryId: string | undefined;
          try {
            const logRows = await fetchWaterIntakeLogLive(
              resolvedEntryDate,
              targetServerConfig
            );
            const matched = logRows.find((entry) => {
              const rowClientId = (entry as { client_id?: unknown }).client_id;
              return (
                typeof rowClientId === 'string' &&
                (rowClientId.trim() === replayKey ||
                  rowClientId.trim() === clientId)
              );
            });
            if (matched?.id) {
              matchingEntryId = matched.id;
            }
          } catch (error) {
            addLog(
              `Watch queued water tap cancellation lookup failed: ${String(error)}`,
              'WARNING'
            );
            return 'pending';
          }
          cancelAckOutcome = true;
          if (matchingEntryId) {
            try {
              await deleteWaterIntakeLogEntry(
                matchingEntryId,
                targetServerConfig
              );
              advanceWaterRefreshSeq(ownerKey, resolvedEntryDate);
            } catch (error) {
              if (error instanceof ApiError && error.statusCode === 404) {
                advanceWaterRefreshSeq(ownerKey, resolvedEntryDate);
                cancelAckOutcome = true;
              } else if (isPermanentWatchClientRejection(error)) {
                cancelAckOutcome = false;
              } else {
                addLog(
                  `Watch queued water tap cancellation delete failed: ${String(error)}`,
                  'WARNING'
                );
                return 'pending';
              }
            }
          }
          consumeCreatedWaterEntryId(ownerKey, clientId);
        }
      }
      handledWaterClientIdsRef.current.delete(clientId);
      ackedClientIdsRef.current = ackedClientIdsRef.current.filter(
        (id) => id !== clientId
      );
      await persistAckState();
      const invalidateDay = resolvedEntryDate || getTodayDate();
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: dailySummaryQueryKey(invalidateDay),
        }),
        queryClient.invalidateQueries({
          queryKey: waterIntakeLogQueryKey(invalidateDay),
        }),
        invalidateIntakeKinetics(queryClient, invalidateDay),
      ]);
      await WatchConnectivity.sendAck(clientId, cancelAckOutcome);
      await pushContextRef.current();
      return 'settled';
    },
    [
      advanceWaterRefreshSeq,
      consumeCreatedWaterEntryId,
      persistAckState,
      recordCreatedWaterEntryId,
    ]
  );

  const reconcilePendingCancelledQueuedTaps =
    useCallback(async (): Promise<void> => {
      await ensureAckStateHydrated();
      const candidates: {
        ownerKey: string;
        clientId: string;
        entryDate: string;
        replayKey: string;
      }[] = [];
      for (const [
        ownerKey,
        entries,
      ] of createdWaterEntryIdByTapRef.current.entries()) {
        for (const [clientId, recorded] of entries.entries()) {
          if (!isWaterTapCancelled(ownerKey, clientId)) continue;
          if (!recorded.startsWith(QUEUED_WATER_OUTBOX_PREFIX)) continue;
          const rawQueued = recorded.slice(QUEUED_WATER_OUTBOX_PREFIX.length);
          const sepIdx = rawQueued.indexOf('|');
          const entryDate = sepIdx > 0 ? rawQueued.slice(0, sepIdx) : '';
          const replayKey =
            sepIdx > 0 ? rawQueued.slice(sepIdx + 1) : rawQueued;
          candidates.push({ ownerKey, clientId, entryDate, replayKey });
        }
      }
      for (const c of candidates) {
        try {
          await reconcileCancelledQueuedWaterTap(
            c.ownerKey,
            c.clientId,
            c.entryDate,
            c.replayKey
          );
        } catch (error) {
          addLog(
            `Watch queued water tap reconciliation failed for ${c.clientId}: ${String(error)}`,
            'WARNING'
          );
        }
      }
    }, [
      ensureAckStateHydrated,
      isWaterTapCancelled,
      reconcileCancelledQueuedWaterTap,
    ]);

  const handleWaterTap = useCallback(
    async (payload: WatchWaterIntakePayload): Promise<void> => {
      if (!WatchConnectivity) return;
      if (!(await isPayloadForActiveServer(payload))) return;
      await ensureAckStateHydrated();
      const ownerKey =
        payload.ownerId?.trim() ||
        (await getActiveServerConfigId())?.trim() ||
        '';
      if (payload.clientId && isWaterTapCancelled(ownerKey, payload.clientId)) {
        await WatchConnectivity.sendAck(payload.clientId, true);
        return;
      }
      if (
        payload.clientId &&
        handledWaterClientIdsRef.current.has(payload.clientId)
      ) {
        // A resend of something we've already seen. Re-acknowledge it, the
        // way `handleCheckIn` does: without this, a tap whose write landed but
        // whose ack was lost would be deduped in silence on every retry and
        // sit on the watch as `.queued` forever.
        //
        // Only when it actually landed, though. This set is reserved BEFORE
        // the write, so an id in it may still be in flight — that attempt
        // sends its own ack, success or failure, and claiming success here
        // would be guessing at an outcome we don't have yet. The reservation
        // is never persisted, so an id restored from disk is always one whose
        // outcome was recorded: there is no restart in which this branch waits
        // on an attempt that no longer exists.
        if (ackedClientIdsRef.current.includes(payload.clientId)) {
          await WatchConnectivity.sendAck(payload.clientId, true);
        }
        return;
      }
      // Reserved BEFORE the write rather than after it. `changeWaterIntake` is
      // additive — one tap adds one serving — so two deliveries of the same
      // clientId add two servings. WatchConnectivity makes no once-only
      // delivery promise (which is why this set exists at all), and a
      // redelivery arriving while the first request is still in flight sails
      // past a check that only records the id on completion.
      //
      // `handleCheckIn` can keep recording afterwards: it upserts by date, so
      // writing the same check-in twice is writing it once.
      //
      // Held in memory only, deliberately not persisted. Only outcomes we know
      // go to disk. A reservation on disk outlives the attempt that made it, so
      // a process that died mid-write would come back with the id reserved,
      // absent from both the acked and failed lists, and nothing alive to
      // resolve it — every resend silently suppressed and the tap `.queued`
      // until midnight. Leaving it in memory means such a tap is simply retried:
      // a possible duplicate, bounded to a crash inside the write itself, rather
      // than a stall no one can clear. `clientId` never reaches the server, so
      // there is no third option here short of idempotency at the write.
      if (payload.clientId)
        handledWaterClientIdsRef.current.add(payload.clientId);

      try {
        const tapGeneration = accountGeneration();
        if (payload.clientId && payload.entryDate) {
          recordUncertainWaterWrite(
            ownerKey,
            payload.clientId,
            payload.entryDate
          );
          await persistAckState();
          if (
            accountGeneration() !== tapGeneration ||
            !(await isPayloadForActiveServer(payload))
          ) {
            handledWaterClientIdsRef.current.delete(payload.clientId);
            return;
          }
        }
        // One tap = one full serving of that container, same as the phone's
        // own + button. With the server away the drink is kept on the phone
        // and uploads later, so the watch is told it is safe either way.
        const result = await logDrinkOrQueue(
          payload.entryDate,
          payload.containerId,
          payload.clientId
        );
        if (payload.clientId) {
          consumeUncertainWaterWrite(ownerKey, payload.clientId);
        }
        const response = result.queued ? null : result.response;

        let createdEntryId = extractCreatedWaterEntryId(response);
        if (!result.queued && !createdEntryId && payload.clientId) {
          try {
            const refreshedLog = await fetchWaterIntakeLog(payload.entryDate);
            const matched = refreshedLog.find((entry) => {
              const rowClientId = (entry as { client_id?: unknown }).client_id;
              return (
                typeof rowClientId === 'string' &&
                rowClientId.trim() === payload.clientId
              );
            });
            if (matched?.id) {
              createdEntryId = matched.id;
            }
          } catch {
            // Only authoritative client_id matches are accepted; never guess rows.
          }
        }
        if (payload.clientId) {
          if (result.queued) {
            const replayKey = result.replayKey || payload.clientId;
            recordCreatedWaterEntryId(
              ownerKey,
              payload.clientId,
              `${QUEUED_WATER_OUTBOX_PREFIX}${payload.entryDate}|${replayKey}`
            );
          } else {
            recordCreatedWaterEntryId(
              ownerKey,
              payload.clientId,
              createdEntryId ?? COMMITTED_WATER_NO_ROW_ID
            );
          }
        }

        if (
          payload.clientId &&
          isWaterTapCancelled(ownerKey, payload.clientId)
        ) {
          handledWaterClientIdsRef.current.delete(payload.clientId);
          const recorded = peekCreatedWaterEntryId(ownerKey, payload.clientId);
          let cancelAckOutcome: boolean | null = null;
          if (recorded?.startsWith(QUEUED_WATER_OUTBOX_PREFIX)) {
            const rawQueued = recorded.slice(QUEUED_WATER_OUTBOX_PREFIX.length);
            const sepIdx = rawQueued.indexOf('|');
            const queuedDate =
              sepIdx > 0 ? rawQueued.slice(0, sepIdx) : payload.entryDate;
            const replayKey =
              sepIdx > 0 ? rawQueued.slice(sepIdx + 1) : rawQueued;
            await persistAckState();
            await reconcileCancelledQueuedWaterTap(
              ownerKey,
              payload.clientId,
              queuedDate,
              replayKey
            );
            return;
          } else if (recorded === COMMITTED_WATER_NO_ROW_ID || !recorded) {
            consumeCreatedWaterEntryId(ownerKey, payload.clientId);
            cancelAckOutcome = false;
          } else {
            const targetServerConfig = await resolveWatchServerConfig(
              ownerKey || undefined
            );
            if (!targetServerConfig) {
              await persistAckState();
              return;
            }
            try {
              await deleteWaterIntakeLogEntry(recorded, targetServerConfig);
              consumeCreatedWaterEntryId(ownerKey, payload.clientId);
              cancelAckOutcome = true;
            } catch (deleteError) {
              if (
                deleteError instanceof ApiError &&
                deleteError.statusCode === 404
              ) {
                consumeCreatedWaterEntryId(ownerKey, payload.clientId);
                cancelAckOutcome = true;
              } else if (isPermanentWatchClientRejection(deleteError)) {
                consumeCreatedWaterEntryId(ownerKey, payload.clientId);
                cancelAckOutcome = false;
              } else {
                addLog(
                  `Compensating watch water delete failed: ${String(deleteError)}`,
                  'WARNING'
                );
              }
            }
          }
          await persistAckState();
          await Promise.all([
            queryClient.invalidateQueries({
              queryKey: dailySummaryQueryKey(payload.entryDate),
            }),
            queryClient.invalidateQueries({
              queryKey: waterIntakeLogQueryKey(payload.entryDate),
            }),
            invalidateIntakeKinetics(queryClient, payload.entryDate),
          ]);
          if (cancelAckOutcome !== null) {
            await WatchConnectivity.sendAck(payload.clientId, cancelAckOutcome);
          }
          await pushContextRef.current();
          return;
        }

        if (response && typeof response.water_ml === 'number') {
          queryClient.setQueryData<DailySummaryRawData>(
            dailySummaryQueryKey(payload.entryDate),
            (old) => {
              if (!old) return old;
              return {
                ...old,
                waterIntake: {
                  ...old.waterIntake,
                  water_ml: response.water_ml,
                },
              };
            }
          );
        }

        // Acknowledged both ways: immediately when the watch is reachable,
        // and durably through the context push. A retry of a tap that
        // previously failed also clears it from the failed list, so the watch
        // doesn't keep a red dot for something that has since gone through.
        ackedClientIdsRef.current = [
          ...ackedClientIdsRef.current,
          payload.clientId,
        ].slice(-20);
        failedClientIdsRef.current = failedClientIdsRef.current.filter(
          (id) => id !== payload.clientId
        );
        await persistAckState();
        await WatchConnectivity.sendAck(payload.clientId, true);

        // Awaited so the next context push carries both the updated day total
        // (including food-linked container calories/water) and the new log row.
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: dailySummaryQueryKey(payload.entryDate),
          }),
          queryClient.invalidateQueries({
            queryKey: waterIntakeLogQueryKey(payload.entryDate),
          }),
          invalidateIntakeKinetics(queryClient, payload.entryDate),
        ]);

        addLog(
          `Watch water tap logged for ${payload.entryDate}: container ${payload.containerId}`,
          'INFO'
        );
        await pushContextRef.current();
      } catch (error) {
        if (payload.clientId) {
          handledWaterClientIdsRef.current.delete(payload.clientId);
          if (isPermanentWatchClientRejection(error)) {
            consumeUncertainWaterWrite(ownerKey, payload.clientId);
            failedClientIdsRef.current = [
              ...failedClientIdsRef.current,
              payload.clientId,
            ].slice(-20);
            await persistAckState();
            await WatchConnectivity.sendAck(payload.clientId, false);
            await pushContextRef.current();
          }
        }
        addLog(`Watch water tap failed to save: ${String(error)}`, 'ERROR');
      }
    },
    [
      consumeCreatedWaterEntryId,
      consumeUncertainWaterWrite,
      ensureAckStateHydrated,
      isWaterTapCancelled,
      peekCreatedWaterEntryId,
      persistAckState,
      reconcileCancelledQueuedWaterTap,
      recordCreatedWaterEntryId,
      recordUncertainWaterWrite,
    ]
  );

  const handleWaterTapCancel = useCallback(
    async (payload: WatchWaterTapCancelPayload): Promise<void> => {
      if (!WatchConnectivity) return;
      if (!(await isPayloadForActiveServer(payload))) return;
      const clientId = payload.clientId?.trim() ?? '';
      if (!clientId) return;
      await ensureAckStateHydrated();
      const ownerKey =
        payload.ownerId?.trim() ||
        (await getActiveServerConfigId())?.trim() ||
        '';
      markWaterTapCancelled(ownerKey, clientId);
      await persistAckState();
      const recorded = peekCreatedWaterEntryId(ownerKey, clientId);
      if (recorded !== undefined) {
        if (recorded.startsWith(QUEUED_WATER_OUTBOX_PREFIX)) {
          const rawQueued = recorded.slice(QUEUED_WATER_OUTBOX_PREFIX.length);
          const sepIdx = rawQueued.indexOf('|');
          const queuedDate = sepIdx > 0 ? rawQueued.slice(0, sepIdx) : '';
          const replayKey =
            sepIdx > 0 ? rawQueued.slice(sepIdx + 1) : rawQueued;
          try {
            await reconcileCancelledQueuedWaterTap(
              ownerKey,
              clientId,
              queuedDate,
              replayKey
            );
          } catch (error) {
            addLog(
              `Watch queued water tap cancellation failed: ${String(error)}`,
              'WARNING'
            );
          }
          return;
        }
        let cancelAckOutcome: boolean;
        if (recorded === COMMITTED_WATER_NO_ROW_ID) {
          consumeCreatedWaterEntryId(ownerKey, clientId);
          cancelAckOutcome = false;
        } else {
          const targetServerConfig = await resolveWatchServerConfig(
            ownerKey || undefined
          );
          if (!targetServerConfig) {
            return;
          }
          try {
            await deleteWaterIntakeLogEntry(recorded, targetServerConfig);
            consumeCreatedWaterEntryId(ownerKey, clientId);
            cancelAckOutcome = true;
          } catch (error) {
            if (error instanceof ApiError && error.statusCode === 404) {
              consumeCreatedWaterEntryId(ownerKey, clientId);
              cancelAckOutcome = true;
            } else if (isPermanentWatchClientRejection(error)) {
              consumeCreatedWaterEntryId(ownerKey, clientId);
              cancelAckOutcome = false;
            } else {
              addLog(
                `Watch water tap cancellation delete failed: ${String(error)}`,
                'WARNING'
              );
              return;
            }
          }
        }
        handledWaterClientIdsRef.current.delete(clientId);
        ackedClientIdsRef.current = ackedClientIdsRef.current.filter(
          (id) => id !== clientId
        );
        await persistAckState();
        const today = getTodayDate();
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: dailySummaryQueryKey(today),
          }),
          queryClient.invalidateQueries({
            queryKey: waterIntakeLogQueryKey(today),
          }),
          invalidateIntakeKinetics(queryClient, today),
        ]);
        await WatchConnectivity.sendAck(clientId, cancelAckOutcome);
        await pushContextRef.current();
        return;
      }
      // If `handleWaterTap` is currently in flight for this clientId, let it
      // observe `isWaterTapCancelled` on completion and send the truthful ack.
      if (handledWaterClientIdsRef.current.has(clientId)) {
        return;
      }
      const uncertainEntryDate = peekUncertainWaterWriteDate(
        ownerKey,
        clientId
      );
      if (uncertainEntryDate) {
        const targetServerConfig = await resolveWatchServerConfig(
          ownerKey || undefined
        );
        if (!targetServerConfig) {
          return;
        }
        let matchingEntryId: string | undefined;
        try {
          const logRows = await fetchWaterIntakeLogLive(
            uncertainEntryDate,
            targetServerConfig
          );
          const matched = logRows.find((entry) => {
            const rowClientId = (entry as { client_id?: unknown }).client_id;
            return (
              typeof rowClientId === 'string' && rowClientId.trim() === clientId
            );
          });
          if (matched?.id) {
            matchingEntryId = matched.id;
          }
        } catch (error) {
          addLog(
            `Watch water tap cancellation lookup failed: ${String(error)}`,
            'WARNING'
          );
          return;
        }
        let cancelAckOutcome = true;
        if (matchingEntryId) {
          try {
            await deleteWaterIntakeLogEntry(
              matchingEntryId,
              targetServerConfig
            );
          } catch (error) {
            if (error instanceof ApiError && error.statusCode === 404) {
              cancelAckOutcome = true;
            } else if (isPermanentWatchClientRejection(error)) {
              cancelAckOutcome = false;
            } else {
              addLog(
                `Watch water tap cancellation delete failed: ${String(error)}`,
                'WARNING'
              );
              return;
            }
          }
        }
        consumeUncertainWaterWrite(ownerKey, clientId);
        handledWaterClientIdsRef.current.delete(clientId);
        ackedClientIdsRef.current = ackedClientIdsRef.current.filter(
          (id) => id !== clientId
        );
        await persistAckState();
        const today = getTodayDate();
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: dailySummaryQueryKey(today),
          }),
          queryClient.invalidateQueries({
            queryKey: waterIntakeLogQueryKey(today),
          }),
          invalidateIntakeKinetics(queryClient, today),
        ]);
        await WatchConnectivity.sendAck(clientId, cancelAckOutcome);
        await pushContextRef.current();
        return;
      }
      await WatchConnectivity.sendAck(clientId, true);
    },
    [
      consumeCreatedWaterEntryId,
      consumeUncertainWaterWrite,
      ensureAckStateHydrated,
      markWaterTapCancelled,
      peekCreatedWaterEntryId,
      peekUncertainWaterWriteDate,
      persistAckState,
      reconcileCancelledQueuedWaterTap,
    ]
  );

  /**
   * A delete requested from the watch's water log view. The watch has already
   * removed the row optimistically; the authoritative list arrives in the
   * context push at the end, which restores it if this failed.
   */
  const handleWaterDelete = useCallback(
    async (payload: WatchWaterDeletePayload): Promise<void> => {
      if (!WatchConnectivity) return;
      if (!(await isPayloadForActiveServer(payload))) return;
      await ensureAckStateHydrated();
      if (
        payload.clientId &&
        handledWaterClientIdsRef.current.has(payload.clientId)
      ) {
        // A resend. Re-acknowledge one that already landed, so a watch whose
        // ack was lost can settle it — same rule as `handleWaterTap`.
        if (ackedClientIdsRef.current.includes(payload.clientId)) {
          await WatchConnectivity.sendAck(payload.clientId, true);
        }
        return;
      }
      if (!payload.entryId) return;
      // Reserved before the write, like a tap's. A delete is idempotent at the
      // server, but two in flight would have the second fail against a row
      // that is already gone — reported to the watch as a failure it can do
      // nothing about.
      // In memory only, for the reason given in `handleWaterTap`.
      if (payload.clientId)
        handledWaterClientIdsRef.current.add(payload.clientId);

      const today = getTodayDate();
      try {
        // The server decrements the day's total as part of this, so there's
        // no separate total adjustment to make here. A 404 means the row was
        // already removed (for example on a direct-DELETE retry), which settles
        // through the same success ack and cache-refresh path.
        try {
          await deleteWaterIntakeLogEntry(payload.entryId);
        } catch (deleteError) {
          if (
            !(deleteError instanceof ApiError) ||
            deleteError.statusCode !== 404
          ) {
            throw deleteError;
          }
        }

        ackedClientIdsRef.current = [
          ...ackedClientIdsRef.current,
          payload.clientId,
        ].slice(-20);
        failedClientIdsRef.current = failedClientIdsRef.current.filter(
          (id) => id !== payload.clientId
        );
        await persistAckState();
        await WatchConnectivity.sendAck(payload.clientId, true);

        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: dailySummaryQueryKey(today),
          }),
          queryClient.invalidateQueries({
            queryKey: waterIntakeLogQueryKey(today),
          }),
          // The server also deletes a food entry linked to the log row (a
          // drink container tied to a food, possibly alcoholic), and the
          // delete carries no day: the row can be from an earlier day the
          // watch still lists, so refresh every day's curves.
          invalidateIntakeKinetics(queryClient),
        ]);

        addLog(`Watch deleted water log entry ${payload.entryId}`, 'INFO');
        await pushContextRef.current();
      } catch (error) {
        if (payload.clientId) {
          handledWaterClientIdsRef.current.delete(payload.clientId);
          if (isPermanentWatchClientRejection(error)) {
            failedClientIdsRef.current = [
              ...failedClientIdsRef.current,
              payload.clientId,
            ].slice(-20);
            await persistAckState();
            await WatchConnectivity.sendAck(payload.clientId, false);
            await pushContextRef.current();
          }
        }
        addLog(`Watch water delete failed: ${String(error)}`, 'ERROR');
      }
    },
    [ensureAckStateHydrated, persistAckState]
  );

  /**
   * A dose ticked on the watch's Medications page. Acknowledged like a water
   * tap (reserve the id, write, ack both ways, push), but the write itself is
   * idempotent: it reads the day's entries first and only creates one when the
   * slot has none, so a redelivery that slips past the dedupe set cannot log
   * the dose twice. A skipped or schedule-less (web-logged) entry for the slot
   * is updated to taken instead, the same way the phone's own dose row does.
   * An un-tick (`taken: false`) deletes the slot's taken or skipped entry, and
   * is a no-op when there is none. `skipped: true` marks a scheduled slot
   * skipped the same way, creating or updating its entry.
   */
  const processMedicationTaken = useCallback(
    async (payload: WatchMedicationTakenPayload): Promise<void> => {
      if (!WatchConnectivity) return;
      if (!(await isPayloadForActiveServer(payload))) return;
      await ensureAckStateHydrated();
      if (
        payload.clientId &&
        handledMedicationClientIdsRef.current.has(payload.clientId)
      ) {
        // Same rule as `handleWaterTap`: only re-acknowledge what landed.
        if (ackedClientIdsRef.current.includes(payload.clientId)) {
          await WatchConnectivity.sendAck(payload.clientId, true);
        }
        return;
      }
      if (payload.clientId)
        handledMedicationClientIdsRef.current.add(payload.clientId);

      try {
        const entries = await listEntries({
          fromDate: payload.entryDate,
          toDate: payload.entryDate,
        });
        // The slots matter too: an entry logged without one (the web, the API)
        // belongs to a single slot, the one nearest the time it was taken. A
        // failure here goes to the catch below like a failed entry read: without
        // the slots a tap could duplicate a dose or clear nothing, and the catch
        // releases the client id so the watch retries.
        const medications = await queryClient.ensureQueryData({
          queryKey: medicationsListQueryKey({ activeOnly: true }),
          queryFn: () => listMedications({ activeOnly: true }),
        });
        const write = watchMedicationWrite(
          payload,
          entries,
          medications,
          getDeviceTimezone()
        );
        if (write.kind === 'delete') {
          await deleteEntry(write.entryId);
        } else if (write.kind === 'update') {
          await updateEntry(write.entryId, {
            schedule_id: payload.scheduleId,
            status: write.status,
            taken_at: new Date().toISOString(),
          });
        } else if (write.kind === 'create') {
          await createEntry({
            medication_id: payload.medicationId,
            ...(payload.scheduleId ? { schedule_id: payload.scheduleId } : {}),
            status: write.status,
            entry_date: payload.entryDate,
            // As the phone's own create: a skipped dose was never taken.
            taken_at:
              write.status === 'skipped' ? undefined : new Date().toISOString(),
          });
        }

        ackedClientIdsRef.current = [
          ...ackedClientIdsRef.current,
          payload.clientId,
        ].slice(-20);
        failedClientIdsRef.current = failedClientIdsRef.current.filter(
          (id) => id !== payload.clientId
        );
        await persistAckState();
        await WatchConnectivity.sendAck(payload.clientId, true);

        // Awaited so the push below carries the new entry.
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: medicationEntriesQueryKey({
              fromDate: payload.entryDate,
              toDate: payload.entryDate,
            }),
          }),
          queryClient.invalidateQueries({
            queryKey: dailySummaryQueryKey(payload.entryDate),
          }),
        ]);
        invalidateMedicationEntryCaches(queryClient);

        addLog(
          `Watch medication dose ${write.kind === 'delete' ? 'unmarked' : write.kind === 'none' ? 'unchanged' : write.status} for ${payload.entryDate}: ${payload.medicationId}`,
          'INFO'
        );
        await pushContextRef.current();
      } catch (error) {
        if (payload.clientId) {
          handledMedicationClientIdsRef.current.delete(payload.clientId);
          if (isPermanentWatchClientRejection(error)) {
            failedClientIdsRef.current = [
              ...failedClientIdsRef.current,
              payload.clientId,
            ].slice(-20);
            await persistAckState();
            await WatchConnectivity.sendAck(payload.clientId, false);
            await pushContextRef.current();
          }
        }
        addLog(
          `Watch medication dose failed to save: ${String(error)}`,
          'ERROR'
        );
      }
    },
    [ensureAckStateHydrated, persistAckState]
  );

  // One at a time, in arrival order: a tick followed quickly by an un-tick
  // must not have the un-tick read the day's entries before the tick lands.
  const medicationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const handleMedicationTaken = useCallback(
    (payload: WatchMedicationTakenPayload): Promise<void> => {
      const run = medicationQueueRef.current.then(() =>
        processMedicationTaken(payload)
      );
      medicationQueueRef.current = run.catch(() => undefined);
      return run;
    },
    [processMedicationTaken]
  );

  // Latest handlers, read by the subscriptions below.
  //
  // Without this, the subscription effect had to list every handler as a dep,
  // so logging a single meal tore down five native listeners and an AppState
  // listener and rebuilt them. It also conflated two jobs: subscribing, and
  // pushing when the data changed. They're separate effects now.
  // Written in an effect rather than during render: a ref is mutable state, and
  // touching `.current` on the way through render is exactly what
  // `react-hooks/refs` forbids. The one-render lag that introduces is harmless
  // here — these events arrive from the native side long after mount.
  const handleWatchServerSynced = useCallback(
    async (payload: WatchServerSyncedPayload): Promise<void> => {
      if (!(await isPayloadForActiveServer(payload))) return;
      const expectedOwnerId =
        payload.ownerId?.trim() ||
        (await getActiveServerConfigId()) ||
        undefined;
      const directClientId = payload.clientId?.trim() ?? '';
      const today = getTodayDate();
      const areWaterQueriesFresh = (dates: string[]): boolean =>
        dates.every((d) => {
          const queries = [
            ...queryClient.getQueryCache().findAll({
              queryKey: dailySummaryQueryKey(d),
              type: 'active',
            }),
            ...queryClient.getQueryCache().findAll({
              queryKey: waterIntakeLogQueryKey(d),
              type: 'active',
            }),
          ];
          return queries.every(
            (q) =>
              !q.state.isInvalidated &&
              q.state.status === 'success' &&
              q.state.fetchStatus !== 'paused'
          );
        });
      const areFastingQueriesFresh = (): boolean => {
        const queries = queryClient.getQueryCache().findAll({
          queryKey: fastingCurrentQueryKey,
          type: 'active',
        });
        return queries.every(
          (q) =>
            !q.state.isInvalidated &&
            q.state.status === 'success' &&
            q.state.fetchStatus !== 'paused'
        );
      };
      const areMedicationQueriesFresh = (dates: string[]): boolean =>
        dates.every((d) => {
          const queries = queryClient.getQueryCache().findAll({
            queryKey: medicationEntriesQueryKey({ fromDate: d, toDate: d }),
            type: 'active',
          });
          return queries.every(
            (q) =>
              !q.state.isInvalidated &&
              q.state.status === 'success' &&
              q.state.fetchStatus !== 'paused'
          );
        });
      const areCheckInQueriesFresh = (
        dates: string[],
        rangeStart: string
      ): boolean => {
        const queries = [
          ...dates.flatMap((d) =>
            queryClient.getQueryCache().findAll({
              queryKey: measurementsQueryKey(d),
              type: 'active',
            })
          ),
          ...queryClient.getQueryCache().findAll({
            queryKey: measurementsRangeQueryKey(rangeStart, today),
            type: 'active',
          }),
        ];
        return queries.every(
          (q) =>
            !q.state.isInvalidated &&
            q.state.status === 'success' &&
            q.state.fetchStatus !== 'paused'
        );
      };
      const maxActiveUpdatedAt = (queryKey: readonly unknown[]): number => {
        const queries = queryClient
          .getQueryCache()
          .findAll({ queryKey, type: 'active' });
        let latest = 0;
        for (const q of queries) {
          if (q.state.dataUpdatedAt > latest) {
            latest = q.state.dataUpdatedAt;
          }
        }
        return latest;
      };
      // When this hook's outbound queries are disabled (or `forceIfMissing` is
      // set for a feature-gated query like fasting), cancel any pre-write
      // in-flight fetch, mark cached data invalidated, and stamp Date.now() so
      // a direct ack cannot accompany stale cached data once re-enabled.
      const resolveDirectAckWatermark = async (
        queryKey: readonly unknown[],
        forceIfMissing: boolean = !outboundActiveRef.current
      ): Promise<number> => {
        const activeUpdatedAt = maxActiveUpdatedAt(queryKey);
        if (activeUpdatedAt > 0 || !forceIfMissing) return activeUpdatedAt;
        await queryClient.cancelQueries({ queryKey });
        await queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
        return Date.now();
      };
      const recordDirectAck = async (
        entry: Omit<
          DirectAckEntry,
          | 'minFlushVersion'
          | 'requiresCurrentSessionFetch'
          | 'publishedInCurrentSession'
        >
      ): Promise<boolean> => {
        await ensureAckStateHydrated();
        if (!(await isPayloadForActiveServer({ ownerId: expectedOwnerId }))) {
          return false;
        }
        const requiredFlushVersion = nextDirectAckFlushVersionRef.current + 1;
        nextDirectAckFlushVersionRef.current = requiredFlushVersion;
        // Hold direct acks in directAcksRef with full provenance (never
        // downgrading into plain ackedClientIdsRef) until a fresh rendered
        // snapshot for this owner/day publishes them.
        directAcksRef.current.delete(entry.clientId);
        directAcksRef.current.set(entry.clientId, {
          ...entry,
          minFlushVersion: requiredFlushVersion,
          requiresCurrentSessionFetch: false,
          publishedInCurrentSession: false,
        });
        while (directAcksRef.current.size > 20) {
          const oldest = directAcksRef.current.keys().next().value;
          if (oldest === undefined) break;
          directAcksRef.current.delete(oldest);
        }
        failedClientIdsRef.current = failedClientIdsRef.current.filter(
          (id) => id !== entry.clientId
        );
        await persistAckState();
        if (AppState.currentState === 'active') {
          pushGenerationRef.current += 1;
          setDirectAckFlushVersion(requiredFlushVersion);
        }
        return true;
      };
      switch (payload.domain) {
        case 'medications': {
          const dates =
            payload.entryDate && payload.entryDate !== today
              ? [payload.entryDate, today]
              : [today];
          const targetEntryKeys = new Set(
            dates.map((d) =>
              JSON.stringify(
                medicationEntriesQueryKey({ fromDate: d, toDate: d })
              )
            )
          );
          let medRefetchSucceeded = false;
          try {
            await Promise.all([
              ...dates.map((d) =>
                queryClient.invalidateQueries(
                  {
                    queryKey: medicationEntriesQueryKey({
                      fromDate: d,
                      toDate: d,
                    }),
                  },
                  { throwOnError: true }
                )
              ),
              queryClient.invalidateQueries({
                queryKey: glucoseContextQueryKeyRoot,
              }),
              queryClient.invalidateQueries({
                queryKey: medicationsRootQueryKey,
              }),
              queryClient.invalidateQueries({
                queryKey: dailySummaryRootQueryKey,
              }),
              queryClient.invalidateQueries({
                queryKey: medicationEntriesQueryKey(),
                predicate: (q) =>
                  !targetEntryKeys.has(JSON.stringify(q.queryKey)),
              }),
            ]);
            medRefetchSucceeded = areMedicationQueriesFresh(dates);
          } catch (error) {
            addLog(
              `Watch direct medications refetch failed: ${String(error)}`,
              'WARNING'
            );
          }
          if (
            directClientId &&
            medRefetchSucceeded &&
            summaryDateRef.current === today
          ) {
            const medWatermark = await resolveDirectAckWatermark(
              medicationEntriesQueryKey({ fromDate: today, toDate: today })
            );
            const recorded = await recordDirectAck({
              clientId: directClientId,
              ownerId: expectedOwnerId ?? '',
              domain: 'medications',
              day: payload.entryDate ?? today,
              dailySummaryUpdatedAt: 0,
              waterLogUpdatedAt: 0,
              fastUpdatedAt: 0,
              medicationsUpdatedAt: medWatermark,
              measurementsUpdatedAt: 0,
            });
            if (recorded) return;
          }
          break;
        }
        case 'water': {
          const waterDates = payload.entryDate
            ? payload.entryDate === today
              ? [payload.entryDate]
              : [payload.entryDate, today]
            : [today];
          let waterRefetchSucceeded = false;
          try {
            if (payload.entryDate) {
              await Promise.all([
                ...waterDates.map((d) =>
                  queryClient.invalidateQueries(
                    { queryKey: dailySummaryQueryKey(d) },
                    { throwOnError: true }
                  )
                ),
                ...waterDates.map((d) =>
                  queryClient.invalidateQueries(
                    { queryKey: waterIntakeLogQueryKey(d) },
                    { throwOnError: true }
                  )
                ),
                queryClient.invalidateQueries({
                  queryKey: waterIntakeRangeRootQueryKey,
                  predicate: (query) => {
                    const [, startDate, endDate] = query.queryKey;
                    if (
                      typeof startDate !== 'string' ||
                      typeof endDate !== 'string'
                    ) {
                      return true;
                    }
                    return (
                      startDate <= payload.entryDate! &&
                      payload.entryDate! <= endDate
                    );
                  },
                }),
                invalidateIntakeKinetics(queryClient, payload.entryDate),
              ]);
            } else {
              await Promise.all([
                queryClient.invalidateQueries(
                  { queryKey: dailySummaryRootQueryKey },
                  { throwOnError: true }
                ),
                queryClient.invalidateQueries(
                  { queryKey: waterIntakeLogRootQueryKey },
                  { throwOnError: true }
                ),
                queryClient.invalidateQueries({
                  queryKey: waterIntakeRangeRootQueryKey,
                }),
                invalidateIntakeKinetics(queryClient),
              ]);
            }
            if (directClientId) {
              const generationBeforeLiveFetch = accountGeneration();
              const liveOwnerKey = expectedOwnerId ?? '';
              const requestSeqByDay = new Map<string, number>();
              for (const d of waterDates) {
                const seqKey = `${liveOwnerKey}::${d}`;
                const nextSeq =
                  (waterRefreshSeqRef.current.get(seqKey) ?? 0) + 1;
                waterRefreshSeqRef.current.set(seqKey, nextSeq);
                requestSeqByDay.set(d, nextSeq);
              }
              const liveServerConfig =
                await resolveWatchServerConfig(expectedOwnerId);
              if (!liveServerConfig) {
                throw new Error(
                  'Server config unavailable for live water verification'
                );
              }
              const liveWaterSnapshots = await Promise.all(
                waterDates.map(async (d) => {
                  const [log, total] = await Promise.all([
                    fetchWaterIntakeLogLive(d, liveServerConfig),
                    fetchWaterIntakeLive(d, liveServerConfig),
                  ]);
                  return { day: d, log, total };
                })
              );
              if (
                accountGeneration() !== generationBeforeLiveFetch ||
                !(await isPayloadForActiveServer({
                  ownerId: expectedOwnerId,
                })) ||
                accountGeneration() !== generationBeforeLiveFetch
              ) {
                return;
              }
              for (const { day, log, total } of liveWaterSnapshots) {
                if (
                  waterRefreshSeqRef.current.get(`${liveOwnerKey}::${day}`) !==
                  requestSeqByDay.get(day)
                ) {
                  continue;
                }
                queryClient.setQueryData(waterIntakeLogQueryKey(day), log);
                if (total && typeof total.water_ml === 'number') {
                  queryClient.setQueryData<DailySummaryRawData>(
                    dailySummaryQueryKey(day),
                    (old) => {
                      if (!old) return old;
                      return {
                        ...old,
                        waterIntake: {
                          ...old.waterIntake,
                          water_ml: total.water_ml,
                        },
                      };
                    }
                  );
                }
              }
            }
            waterRefetchSucceeded = areWaterQueriesFresh(waterDates);
          } catch (error) {
            addLog(
              `Watch direct water refetch failed: ${String(error)}`,
              'WARNING'
            );
          }
          if (
            directClientId &&
            waterRefetchSucceeded &&
            summaryDateRef.current === today
          ) {
            const summaryWatermark = await resolveDirectAckWatermark(
              dailySummaryQueryKey(today)
            );
            const waterLogWatermark = await resolveDirectAckWatermark(
              waterIntakeLogQueryKey(today)
            );
            const recorded = await recordDirectAck({
              clientId: directClientId,
              ownerId: expectedOwnerId ?? '',
              domain: 'water',
              day: today,
              dailySummaryUpdatedAt: summaryWatermark,
              waterLogUpdatedAt: waterLogWatermark,
              fastUpdatedAt: 0,
              medicationsUpdatedAt: 0,
              measurementsUpdatedAt: 0,
            });
            if (recorded) return;
          }
          break;
        }
        case 'checkIn': {
          const dates =
            payload.entryDate && payload.entryDate !== today
              ? [payload.entryDate, today]
              : [today];
          const rangeStart = addDays(today, -(HISTORY_DAYS - 1));
          let checkInRefetchSucceeded = false;
          try {
            await Promise.all([
              ...dates.map((d) =>
                queryClient.invalidateQueries(
                  { queryKey: measurementsQueryKey(d) },
                  { throwOnError: true }
                )
              ),
              queryClient.invalidateQueries(
                { queryKey: measurementsRangeQueryKey(rangeStart, today) },
                { throwOnError: true }
              ),
            ]);
            refreshHealthSyncCache(queryClient);
            checkInRefetchSucceeded = areCheckInQueriesFresh(dates, rangeStart);
          } catch (error) {
            addLog(
              `Watch direct check-in refetch failed: ${String(error)}`,
              'WARNING'
            );
          }
          if (directClientId && checkInRefetchSucceeded) {
            const measurementsWatermark = Math.max(
              Date.now(),
              maxActiveUpdatedAt(measurementsRangeQueryKey(rangeStart, today))
            );
            const recorded = await recordDirectAck({
              clientId: directClientId,
              ownerId: expectedOwnerId ?? '',
              domain: 'checkIn',
              day: payload.entryDate ?? today,
              dailySummaryUpdatedAt: 0,
              waterLogUpdatedAt: 0,
              fastUpdatedAt: 0,
              medicationsUpdatedAt: 0,
              measurementsUpdatedAt: measurementsWatermark,
            });
            if (recorded) return;
          }
          break;
        }
        case 'fasting': {
          let fastingRefetchSucceeded = false;
          try {
            await Promise.all([
              queryClient.invalidateQueries(
                { queryKey: fastingRootQueryKey },
                { throwOnError: true }
              ),
              queryClient.invalidateQueries({
                queryKey: dailySummaryQueryKey(today),
              }),
            ]);
            fastingRefetchSucceeded = areFastingQueriesFresh();
          } catch (error) {
            addLog(
              `Watch direct fasting refetch failed: ${String(error)}`,
              'WARNING'
            );
          }
          if (directClientId && fastingRefetchSucceeded) {
            // While Fasting is off or outbound is disabled nothing reads the
            // current fast, so the watermark waits for a fresh read after this
            // write rather than matching a stale cached answer.
            const fastWatermark = await resolveDirectAckWatermark(
              fastingCurrentQueryKey,
              true
            );
            const recorded = await recordDirectAck({
              clientId: directClientId,
              ownerId: expectedOwnerId ?? '',
              domain: 'fasting',
              day: today,
              dailySummaryUpdatedAt: 0,
              waterLogUpdatedAt: 0,
              fastUpdatedAt: fastWatermark,
              medicationsUpdatedAt: 0,
              measurementsUpdatedAt: 0,
            });
            if (recorded) return;
          }
          break;
        }
        case 'workout': {
          const workoutDate = payload.entryDate;
          if (workoutDate) {
            invalidateExerciseCache(queryClient, workoutDate);
            if (workoutDate !== today) {
              invalidateExerciseCache(queryClient, today);
            }
            await queryClient.invalidateQueries({
              queryKey: dailySummaryQueryKey(workoutDate),
            });
          } else {
            invalidateExerciseCache(queryClient, today);
            await queryClient.invalidateQueries({
              queryKey: dailySummaryRootQueryKey,
            });
          }
          if (payload.noticeKey) {
            void WatchConnectivity?.ackDirectSyncNotice?.(
              payload.noticeKey
            ).catch(() => undefined);
          }
          break;
        }
        default:
          await queryClient.invalidateQueries({
            queryKey: dailySummaryQueryKey(today),
          });
          break;
      }
      if (
        AppState.currentState === 'active' &&
        (await isPayloadForActiveServer({ ownerId: expectedOwnerId }))
      ) {
        await pushContextRef.current();
      }
    },
    [ensureAckStateHydrated, persistAckState]
  );

  const handlersRef = useRef({
    handleCheckIn,
    handleWaterTap,
    handleWaterDelete,
    handleWaterTapCancel,
    handleMedicationTaken,
    handleWatchServerSynced,
    pushContext,
    catchUpToToday,
    reconcilePendingCancelledQueuedTaps,
    outboundActive,
  });
  useEffect(() => {
    handlersRef.current = {
      handleCheckIn,
      handleWaterTap,
      handleWaterDelete,
      handleWaterTapCancel,
      handleMedicationTaken,
      handleWatchServerSynced,
      pushContext,
      catchUpToToday,
      reconcilePendingCancelledQueuedTaps,
      outboundActive,
    };
  });

  // Subscriptions. Depends on `enabled` and `garminLinked` alone, so these
  // are set up once, and again when Garmin links after mount on a phone where
  // they were skipped for want of a watch transport (or goes, where nothing
  // else needs them).
  useEffect(() => {
    if (!enabled || !WatchConnectivity || !hasWatchTransport()) return;

    // Every inbound event is a chance to notice the day has turned over: each
    // one means the watch is awake and talking to us, which after a night
    // asleep is the first moment anything here runs at all.
    const onEvent =
      <T>(handle: (payload: T) => Promise<void>) =>
      (payload: T) => {
        handlersRef.current.catchUpToToday();
        void handle(payload);
      };

    const checkInSub = WatchConnectivity.addListener('onCheckIn', (payload) => {
      onEvent(handlersRef.current.handleCheckIn)(payload);
    });
    const waterIntakeSub = WatchConnectivity.addListener(
      'onWaterIntake',
      (payload) => {
        onEvent(handlersRef.current.handleWaterTap)(payload);
      }
    );
    const waterDeleteSub = WatchConnectivity.addListener(
      'onWaterDelete',
      (payload) => {
        onEvent(handlersRef.current.handleWaterDelete)(payload);
      }
    );
    const waterTapCancelSub = WatchConnectivity.addListener(
      'onWaterTapCancel',
      (payload) => {
        onEvent(handlersRef.current.handleWaterTapCancel)(payload);
      }
    );
    const medicationTakenSub = WatchConnectivity.addListener(
      'onMedicationTaken',
      (payload) => {
        onEvent(handlersRef.current.handleMedicationTaken)(payload);
      }
    );
    const contextRequestSub = WatchConnectivity.addListener(
      'onContextRequest',
      () => {
        handlersRef.current.catchUpToToday();
        void handlersRef.current.pushContext();
      }
    );
    const reachabilitySub = WatchConnectivity.addListener(
      'onReachabilityChange',
      ({ isReachable }) => {
        if (!isReachable) return;
        handlersRef.current.catchUpToToday();
        void handlersRef.current.pushContext();
      }
    );

    const serverSyncedSub = WatchConnectivity.addListener(
      'onWatchServerSynced',
      (payload) => {
        onEvent(handlersRef.current.handleWatchServerSynced)(payload);
      }
    );

    const claimPendingDirectSyncNotices = (): void => {
      if (typeof WatchConnectivity?.pendingDirectSyncNotices !== 'function') {
        return;
      }
      void WatchConnectivity.pendingDirectSyncNotices()
        .then((notices) => {
          for (const notice of notices) {
            void handlersRef.current.handleWatchServerSynced(notice);
          }
        })
        .catch(() => undefined);
    };

    claimPendingDirectSyncNotices();

    // Coming back to the foreground is the other way a new day first shows up
    // — the app can sit resident for days without re-rendering this hook.
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      handlersRef.current.catchUpToToday();
      setDirectAckFlushVersion((v) =>
        Math.max(v, nextDirectAckFlushVersionRef.current)
      );
      claimPendingDirectSyncNotices();
      void handlersRef.current.reconcilePendingCancelledQueuedTaps();
      if (handlersRef.current.outboundActive) {
        void handlersRef.current.pushContext();
      }
    });
    const uploadsConfirmedUnsub = subscribeUploadsConfirmed(() => {
      void handlersRef.current.reconcilePendingCancelledQueuedTaps();
    });

    return () => {
      checkInSub.remove();
      waterIntakeSub.remove();
      waterDeleteSub.remove();
      waterTapCancelSub.remove();
      medicationTakenSub.remove();
      contextRequestSub.remove();
      reachabilitySub.remove();
      serverSyncedSub.remove();
      appStateSub.remove();
      uploadsConfirmedUnsub();
    };
  }, [enabled, garminLinked]);

  // Push whenever what we'd send changes — `pushContext`'s identity tracks
  // every value it reads. This is what makes food logged on the phone reach the
  // watch immediately instead of waiting for the watch to ask, and it also
  // covers the second push after a day rollover, once react-query has fetched
  // the new day.
  useEffect(() => {
    if (!outboundActive || !WatchConnectivity || !hasWatchTransport()) return;
    void pushContext();
    // `watchOutbound` and `garminLinked` too: a watch paired, or the Garmin
    // sync linked, while the other already keeps `outboundActive` on gets the
    // context at once.
  }, [outboundActive, watchOutbound, garminLinked, pushContext]);
}
