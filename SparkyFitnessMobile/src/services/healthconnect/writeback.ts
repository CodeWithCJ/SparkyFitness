import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  insertRecords,
  deleteRecordsByUuids,
  deleteRecordsByTimeRange,
  getGrantedPermissions,
  MindfulnessSessionType as HcMindfulnessSessionType,
  type HealthConnectRecord,
} from 'react-native-health-connect';
import { fetchMindfulnessDaySummary } from '../api/mindfulnessApi';
import { addLog } from '../LogService';
import { fetchDailySummary } from '../api/dailySummaryApi';
import {
  fetchMeasurementsRange,
  fetchWaterIntakeLog,
} from '../api/measurementsApi';
import { resolveCollapsedFoodEntries } from '../../utils/loggedMealCollapse';
import {
  loadHealthPreference,
  saveHealthPreference,
  HEALTH_PREFERENCE_PREFIX,
} from './preferences';
import { DuplicateCheckUnavailable } from './duplicateCheck';
import { isQuotaExceededError } from './index';
import { loadLastWritebackTime, saveLastWritebackTime } from '../storage';
import {
  foodEntryToNutritionRecord,
  waterMlToHydrationRecord,
  waterLogEntryToHydrationRecord,
  computeWritebackDates,
} from './writebackMappers';
import {
  WRITEBACK_METRICS,
  type WritebackMetric,
  type WritebackDateRange,
  type WritebackRemovalResult,
} from '../../WritebackMetrics';
import {
  EXERCISE_FILTER_OWN_PREF,
  removeExerciseData,
  writeExerciseForDate,
} from './exerciseWriteback';
import { loadExerciseWritebackContext } from '../shared/exerciseWritebackContext';
import {
  checkInRowsByDate,
  keysNamingTrackedRecords,
} from '../shared/bodyWriteback';
import {
  HEALTH_CONNECT_BODY_RECORD_TYPES,
  bodyIdsKeyPrefixFor,
  isHealthConnectBodyMetric,
  writeBodyMetricForDate,
} from './bodyWriteback';
import {
  VO2_IDS_KEY_PREFIX,
  VO2_RECORD_TYPE,
  writeVo2MaxForDate,
} from './vo2Writeback';
import { vo2SeriesByDay } from '../shared/vo2Writeback';
import { fetchRunEstimates } from '../api/reportsApi';
import type { CheckInMeasurementRange } from '../../types/measurements';

type DailySummary = Awaited<ReturnType<typeof fetchDailySummary>>;

// Orchestrates the outbound phase: SparkyFitness diary → Health Connect. Reads the
// daily summary once per date, maps the manually-logged entries to HC records, and
// replaces the previous run's records (delete-then-insert with fresh ids). Android
// only; the iOS entry point is a no-op.

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// Per-date set of clientRecordIds we last wrote, so the next run can delete exactly
// those before inserting fresh ones (handles add / edit / delete uniformly).
const writtenIdsKey = (recordType: string, date: string): string =>
  `writeback${recordType}Ids:${date}`;

const loadWrittenIds = async (
  recordType: string,
  date: string
): Promise<string[]> =>
  (await loadHealthPreference<string[]>(writtenIdsKey(recordType, date))) ?? [];

// Persisted AFTER the insert resolves. A crash in that gap orphans the just-written
// records (the next run can't find them to delete) — a rare, self-correcting-on-edit
// tradeoff we accept rather than a write-ahead log.
const saveWrittenIds = (
  recordType: string,
  date: string,
  ids: string[]
): Promise<void> => saveHealthPreference(writtenIdsKey(recordType, date), ids);

// Content signature of the last successful write for a date, so an unchanged day can
// be skipped entirely (no delete/insert) — Health Connect rate-limits writes, and
// re-writing identical data every sync wastes that quota.
const writtenSignatureKey = (recordType: string, date: string): string =>
  `writeback${recordType}Sig:${date}`;

const loadWrittenSignature = (
  recordType: string,
  date: string
): Promise<string | null> =>
  loadHealthPreference<string>(writtenSignatureKey(recordType, date));

const saveWrittenSignature = (
  recordType: string,
  date: string,
  signature: string
): Promise<void> =>
  saveHealthPreference(writtenSignatureKey(recordType, date), signature);

// Deterministic replace: delete the exact ids we wrote last run, then insert this
// run's records (which carry brand-new, version-suffixed clientRecordIds — see
// writebackMappers). We do NOT rely on Health Connect's clientRecordId+version
// upsert: via the RN bridge it does not reliably overwrite on edit, and re-inserting
// a stable id we just deleted is rejected (HC tombstones deleted clientRecordIds).
// Fresh ids each run sidestep both. Mirrors the read/Garmin provider pattern.
const replaceTrackedRecords = async (
  previousIds: string[],
  recordType: 'Nutrition' | 'Hydration' | 'MindfulnessSession',
  records: HealthConnectRecord[]
): Promise<void> => {
  if (previousIds.length > 0) {
    await deleteRecordsByUuids(recordType, [], previousIds);
  }
  if (records.length > 0) {
    await insertRecords(records);
  }
};

const recordIds = (records: HealthConnectRecord[]): string[] =>
  records
    .map((r) => r.metadata?.clientRecordId)
    .filter((id): id is string => id != null);

// Order-independent content signature for a run's records, excluding metadata: the
// clientRecordId carries a per-run version suffix and clientRecordVersion changes
// every run, so neither belongs in a *content* hash — we want to detect diary
// changes, not the version stamp.
const hashString = (value: string): string => {
  let h = 5381;
  for (let i = 0; i < value.length; i += 1)
    h = ((h << 5) + h + value.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

const recordsSignature = (records: HealthConnectRecord[]): string => {
  const projections = records
    .map((r) => {
      const content = { ...(r as unknown as Record<string, unknown>) };
      delete content.metadata;
      return JSON.stringify(content);
    })
    .sort();
  return hashString(projections.join('|'));
};

type GrantedPermission = { recordType?: string; accessType?: string };

// Select writable metrics once. Duplicate checks separately verify that
// access to other apps' records lasted through the read.
const writableMetrics = (
  metrics: WritebackMetric[],
  granted: GrantedPermission[]
): WritebackMetric[] =>
  metrics.filter((m) => {
    const ok = granted.some(
      (p) => p.recordType === m.recordType && p.accessType === 'write'
    );
    if (!ok)
      addLog(
        `[Writeback] Skipping ${m.defaultLabel}: write permission not granted`,
        'WARNING'
      );
    return ok;
  });

const writeNutritionForDate = async (
  date: string,
  summary: DailySummary,
  version: number
): Promise<void> => {
  const entries = await resolveCollapsedFoodEntries(date, summary.foodEntries);

  // Only write entries that originated in Sparky. Entries with a `source` were
  // imported from a provider (e.g. Health Connect itself) — re-exporting them
  // would duplicate that provider's own data back into HC.
  const records = entries
    .filter((e) => !e.source)
    .map((entry) => foodEntryToNutritionRecord(entry, version))
    .filter((r): r is NonNullable<typeof r> => r !== null);

  const signature = recordsSignature(records);
  if (signature === (await loadWrittenSignature('Nutrition', date))) {
    addLog(`[Writeback] Nutrition ${date}: unchanged — skipped`, 'DEBUG');
    return;
  }

  await replaceTrackedRecords(
    await loadWrittenIds('Nutrition', date),
    'Nutrition',
    records
  );
  await saveWrittenIds('Nutrition', date, recordIds(records));
  await saveWrittenSignature('Nutrition', date, signature);
  addLog(
    `[Writeback] Nutrition ${date}: wrote ${records.length} record(s)`,
    'INFO'
  );
};

/**
 * #1939, #1557: one record per manually-logged drink at its real logged_at
 * timestamp, plus (if the user opted in to add_food_water_to_intake) one
 * synthetic noon-anchored record for the water folded in from logged food,
 * which has no ledger row of its own. Provider-synced (non-manual) ledger
 * rows are never re-exported — same guard as the nutrition path's `!e.source`
 * filter above, applied on the write side so it doesn't lean entirely on the
 * read-side dedup.
 */
const buildHydrationRecords = async (
  date: string,
  summary: DailySummary,
  version: number
): Promise<{ records: HealthConnectRecord[]; deferred: boolean }> => {
  const logEntries = await fetchWaterIntakeLog(date);
  const records: HealthConnectRecord[] = [];

  for (const entry of logEntries) {
    if (entry.source !== 'manual') continue;
    const record = waterLogEntryToHydrationRecord(entry, version);
    if (record) records.push(record);
  }

  const foodMl = summary.waterIntakeBreakdown?.food_ml ?? 0;
  let deferred = false;
  if (foodMl > 0) {
    const remainder = waterMlToHydrationRecord(date, foodMl, version);
    if (remainder) {
      records.push(remainder);
    } else {
      // Noon anchor still in the future for the synthetic remainder. Real
      // ledger rows above never defer, but the remainder's absence would
      // still understate the day, so treat the whole day as unresolved —
      // matching the pre-per-entry deferral contract exactly.
      deferred = true;
    }
  }

  return { records, deferred };
};

const writeHydrationForDate = async (
  date: string,
  summary: DailySummary,
  version: number
): Promise<void> => {
  let records: HealthConnectRecord[];
  let deferred: boolean;
  try {
    ({ records, deferred } = await buildHydrationRecords(
      date,
      summary,
      version
    ));
  } catch (error) {
    addLog(
      `[Writeback] Failed to load water log for ${date}: ${message(error)}`,
      'ERROR'
    );
    return;
  }

  if (deferred) {
    addLog(
      `[Writeback] Hydration ${date}: deferred — noon anchor still in the future`,
      'DEBUG'
    );
    return;
  }

  const signature = recordsSignature(records);
  if (signature === (await loadWrittenSignature('Hydration', date))) {
    addLog(`[Writeback] Hydration ${date}: unchanged — skipped`, 'DEBUG');
    return;
  }

  await replaceTrackedRecords(
    await loadWrittenIds('Hydration', date),
    'Hydration',
    records
  );
  await saveWrittenIds('Hydration', date, recordIds(records));
  await saveWrittenSignature('Hydration', date, signature);
  addLog(
    `[Writeback] Hydration ${date}: wrote ${records.length} record(s)`,
    'INFO'
  );
};

/**
 * Run the writeback phase for the given calendar dates. Gated per-metric on the
 * opt-in preference AND a granted write permission. Each metric/date is isolated so
 * one failure doesn't abort the rest. Returns `false` if a Health Connect quota
 * error stopped the run early, or the check-in read for body measurements failed —
 * the caller holds the cursor so the unwritten dates retry next sync; `true` once
 * every date has been attempted. A metric the user
 * hasn't granted is skipped without holding the cursor (otherwise it would retry
 * forever); a per-date failure is logged and reconciled by the cursor's overlap.
 */
const MINDFULNESS_IDS_PREFIX = 'writebackMindfulnessSessionIds:';

const mapSparkyMindfulnessTypeToHc = (sessionType?: string | null): number => {
  switch (sessionType) {
    case 'meditation':
      return HcMindfulnessSessionType.MEDITATION;
    case 'breathing':
    case 'breathwork':
      return HcMindfulnessSessionType.BREATHING;
    case 'music':
      return HcMindfulnessSessionType.MUSIC;
    case 'movement':
      return HcMindfulnessSessionType.MOVEMENT;
    case 'unguided':
      return HcMindfulnessSessionType.UNGUIDED;
    default:
      return HcMindfulnessSessionType.UNKNOWN;
  }
};

const writeMindfulnessForDate = async (
  date: string,
  version: number
): Promise<void> => {
  const daySummary = await fetchMindfulnessDaySummary(date);
  const sessions = (daySummary.sessions ?? []).filter((session) => {
    const src = (session.provider ?? '').toLowerCase();
    return (
      src !== 'health_connect' &&
      src !== 'healthkit' &&
      src !== 'health connect'
    );
  });

  const records: HealthConnectRecord[] = [];
  for (const session of sessions) {
    const durationMs = Math.max(1, session.duration_seconds ?? 0) * 1000;
    let startMs = session.start_time
      ? new Date(session.start_time).getTime()
      : Number.NaN;
    let endMs = session.end_time
      ? new Date(session.end_time).getTime()
      : Number.NaN;
    if (!Number.isFinite(startMs) && !Number.isFinite(endMs)) {
      if (durationMs <= 0) continue;
      const [y, m, d] = date.split('-').map(Number);
      const dayStart = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
      const dayEnd = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
      const dayNoon = new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
      const createdMs = session.created_at
        ? new Date(session.created_at).getTime()
        : Number.NaN;
      const anchor =
        Number.isFinite(createdMs) &&
        createdMs >= dayStart &&
        createdMs <= dayEnd
          ? createdMs
          : dayNoon;
      if (!Number.isFinite(anchor)) continue;
      if (anchor - durationMs < dayStart) {
        startMs = dayStart;
        endMs = Math.min(dayEnd, dayStart + durationMs);
      } else {
        endMs = anchor;
        startMs = anchor - durationMs;
      }
    } else if (Number.isFinite(startMs) && !Number.isFinite(endMs)) {
      endMs = startMs + durationMs;
    } else if (!Number.isFinite(startMs) && Number.isFinite(endMs)) {
      startMs = endMs - durationMs;
    }
    if (
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) ||
      endMs <= startMs
    )
      continue;
    records.push({
      recordType: 'MindfulnessSession',
      startTime: new Date(startMs).toISOString(),
      endTime: new Date(endMs).toISOString(),
      mindfulnessSessionType: mapSparkyMindfulnessTypeToHc(
        session.session_type
      ),
      notes: session.notes ?? undefined,
      metadata: {
        clientRecordId: `sparky-mindfulness-${session.id}-v${version}`,
        clientRecordVersion: version,
      },
    });
  }

  const sig = JSON.stringify(
    records.map((r) => {
      const rec = r as {
        startTime?: string;
        endTime?: string;
        mindfulnessSessionType?: number;
      };
      return {
        s: rec.startTime,
        e: rec.endTime,
        t: rec.mindfulnessSessionType ?? 0,
      };
    })
  );
  const previousSig = await loadWrittenSignature('MindfulnessSession', date);
  if (previousSig === sig) {
    addLog(`[Writeback] Mindfulness ${date}: unchanged — skipped`, 'DEBUG');
    return;
  }

  const previousIds = await loadWrittenIds('MindfulnessSession', date);
  await replaceTrackedRecords(previousIds, 'MindfulnessSession', records);
  await saveWrittenIds(
    'MindfulnessSession',
    date,
    records
      .map((r) => r.metadata?.clientRecordId)
      .filter((id): id is string => typeof id === 'string')
  );
  await saveWrittenSignature('MindfulnessSession', date, sig);
  addLog(
    `[Writeback] Mindfulness ${date}: wrote ${records.length} record(s)`,
    'INFO'
  );
};

let writebackPhaseQueue: Promise<boolean> = Promise.resolve(true);

/**
 * Runs the outbound phase across `dates`. Returns true when every enabled metric
 * had a chance to run; false when Health Connect's quota stopped us early or a
 * duplicate check was deferred or a window-level read failed (retry remaining
 * work next sync). A per-metric permission the user hasn't granted is skipped
 * without holding the cursor (otherwise it would retry forever); a per-date
 * failure is logged and reconciled by the cursor's overlap.
 *
 * Serialized through a module-level queue so overlapping foreground/background
 * syncs never race on loadWrittenIds / saveWrittenIds and duplicate records (#3413).
 */
export const writebackPhase = (dates: string[]): Promise<boolean> => {
  const next = writebackPhaseQueue.then(
    () => runWritebackPhase(dates),
    () => runWritebackPhase(dates)
  );
  writebackPhaseQueue = next;
  return next;
};

const runWritebackPhase = async (dates: string[]): Promise<boolean> => {
  const enabled = await Promise.all(
    WRITEBACK_METRICS.map((m) => loadHealthPreference<boolean>(m.preferenceKey))
  );
  const active = WRITEBACK_METRICS.filter((_, i) => enabled[i] === true);
  if (active.length === 0) return true;

  let granted: GrantedPermission[];
  try {
    granted = await getGrantedPermissions();
  } catch (error) {
    addLog(
      `[Writeback] Could not verify Health Connect permissions. Will retry next sync. ${message(error)}`,
      'WARNING'
    );
    return false;
  }
  const writable = writableMetrics(active, granted);
  if (writable.length === 0) return true;

  // Also the clientRecordId suffix, so each run writes fresh ids (see writebackMappers).
  const version = Date.now();

  // Exercise needs the profile zone and the weight unit; loaded once per run.
  const exerciseContext = writable.some((m) => m.id === 'exercise')
    ? await loadExerciseWritebackContext()
    : null;

  // Body measurements (#2465) come from the check-in rows, read once for the
  // whole window. A failed read skips them for the window, so the run reports
  // itself incomplete below and the cursor holds, like a quota stop, instead of
  // moving past dates whose body values were never written.
  const bodyMetrics = writable.filter((m) => isHealthConnectBodyMetric(m.id));
  const vo2Metric = writable.find((m) => m.id === 'vo2Max');
  const mindfulnessMetric = writable.find((m) => m.id === 'mindfulness');
  const diaryMetrics = writable.filter(
    (m) =>
      !isHealthConnectBodyMetric(m.id) &&
      m.id !== 'vo2Max' &&
      m.id !== 'mindfulness'
  );
  let checkIns: Map<string, CheckInMeasurementRange> | null = null;
  // A restricted read can recur for every metric and date in the retry window.
  // Keep the details at DEBUG and summarize once, including on a quota stop.
  let deferred = 0;
  const deferredDates = new Set<string>();
  const reasons = new Set<DuplicateCheckUnavailable['reason']>();
  const warnAboutDeferrals = () => {
    if (!deferred) return;
    const days = deferredDates.size;
    addLog(
      `[Writeback] Deferred ${deferred} export${deferred === 1 ? '' : 's'} across ${days} day${days === 1 ? '' : 's'}. ` +
        `Health Connect duplicate checks incomplete (${[...reasons].join(', ')}). Will retry next sync.`,
      'WARNING'
    );
  };
  const stopForQuota = () => {
    warnAboutDeferrals();
    addLog(
      '[Writeback] Health Connect quota exceeded — stopping; resumes next sync',
      'WARNING'
    );
    return false;
  };
  const reportFailure = (
    metric: WritebackMetric,
    date: string,
    error: unknown
  ) => {
    if (error instanceof DuplicateCheckUnavailable) {
      // Let unrelated writes finish, but keep this window for the next sync.
      deferred++;
      deferredDates.add(date);
      reasons.add(error.reason);
      addLog(
        `[Writeback] Deferred ${metric.defaultLabel} for ${date}: ${error.message}`,
        'DEBUG'
      );
      return;
    }
    addLog(
      `[Writeback] Failed ${metric.defaultLabel} for ${date}: ${message(error)}`,
      'ERROR'
    );
  };
  let bodyReadFailed = false;
  let mindfulnessFailed = false;
  if (bodyMetrics.length > 0 && dates.length > 0) {
    try {
      checkIns = checkInRowsByDate(
        await fetchMeasurementsRange(dates[0], dates[dates.length - 1])
      );
    } catch (error) {
      bodyReadFailed = true;
      addLog(
        `[Writeback] Failed to load check-ins: ${message(error)}`,
        'ERROR'
      );
    }
  }

  // The estimate comes from one server read for the whole window. A failed read
  // (or a server without the route) skips it for this window without holding the
  // cursor: the estimate is derived, so the next sync writes it from fresh data.
  let vo2Series: Map<string, number> | null = null;
  if (vo2Metric && dates.length > 0) {
    try {
      vo2Series = vo2SeriesByDay((await fetchRunEstimates()).vo2Max);
    } catch (error) {
      addLog(
        `[Writeback] Failed to load the VO2 max estimate: ${message(error)}`,
        'WARNING'
      );
    }
  }

  for (const date of dates) {
    if (vo2Metric && vo2Series) {
      try {
        await writeVo2MaxForDate(
          date,
          vo2Series.get(date) ?? null,
          version,
          granted.some(
            (p) => p.recordType === VO2_RECORD_TYPE && p.accessType === 'read'
          )
        );
      } catch (error) {
        if (isQuotaExceededError(error)) return stopForQuota();
        reportFailure(vo2Metric, date, error);
      }
    }
    if (checkIns) {
      for (const metric of bodyMetrics) {
        if (!isHealthConnectBodyMetric(metric.id)) continue;
        try {
          await writeBodyMetricForDate(
            metric.id,
            date,
            checkIns.get(date),
            version,
            granted.some(
              (p) =>
                p.recordType === metric.recordType && p.accessType === 'read'
            )
          );
        } catch (error) {
          if (isQuotaExceededError(error)) return stopForQuota();
          reportFailure(metric, date, error);
        }
      }
    }
    if (mindfulnessMetric) {
      try {
        await writeMindfulnessForDate(date, version);
      } catch (error) {
        if (isQuotaExceededError(error)) return stopForQuota();
        mindfulnessFailed = true;
        addLog(
          `[Writeback] Failed ${mindfulnessMetric.defaultLabel} for ${date}: ${message(error)}`,
          'ERROR'
        );
      }
    }
    if (diaryMetrics.length === 0) continue;
    let summary: DailySummary;
    try {
      summary = await fetchDailySummary(date); // once per date, shared by both metrics
    } catch (error) {
      addLog(
        `[Writeback] Failed to load summary for ${date}: ${message(error)}`,
        'ERROR'
      );
      continue;
    }
    for (const metric of diaryMetrics) {
      try {
        if (metric.id === 'nutrition') {
          await writeNutritionForDate(date, summary, version);
        } else if (metric.id === 'exercise') {
          if (exerciseContext) {
            await writeExerciseForDate(
              date,
              summary.exerciseSessions ?? [],
              version,
              {
                ...exerciseContext,
                bmrKcalPerDay: summary.calorieBalance?.bmr ?? null,
                granted,
              }
            );
          }
        } else {
          await writeHydrationForDate(date, summary, version);
        }
      } catch (error) {
        if (isQuotaExceededError(error)) return stopForQuota();
        reportFailure(metric, date, error);
      }
    }
  }
  warnAboutDeferrals();
  return !bodyReadFailed && !mindfulnessFailed && deferred === 0;
};

/**
 * Cursor-aware entry point called from the sync engine. Computes the date window,
 * runs the writeback phase, and advances the cursor only on a complete run (a
 * quota-stopped run keeps the cursor so the unwritten dates retry next sync).
 * Callers wrap this in their own try/catch so writeback can't block inbound sync.
 */
export const runWriteback = async (): Promise<void> => {
  const dates = computeWritebackDates(await loadLastWritebackTime());
  const completed = await writebackPhase(dates);
  if (completed) await saveLastWritebackTime();
};

// Local-calendar-day bounds, as instants, for a Health Connect between-filter.
const dayStartInstant = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
};
const dayEndInstant = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
};

// Our per-date tracking keys (writeback{Type}Ids/Sig:{YYYY-MM-DD}), optionally
// restricted to a date range by the key's trailing day.
const trackingKeysToClear = (
  keys: readonly string[],
  range: WritebackDateRange | null
): string[] =>
  keys.filter((k) => {
    if (!k.startsWith(`${HEALTH_PREFERENCE_PREFIX}:writeback`)) return false;
    if (!k.includes('Ids:') && !k.includes('Sig:')) return false;
    if (!range) return true;
    const day = k.slice(k.lastIndexOf(':') + 1);
    return day >= range.from && day <= range.to;
  });

/** The record types written under their own switch: body measurements and the VO2 max estimate. */
const OPT_IN_RECORD_TYPES = [
  ...HEALTH_CONNECT_BODY_RECORD_TYPES,
  VO2_RECORD_TYPE,
  'MindfulnessSession',
] as const;

/** The start of the per-day id-list keys for an opt-in record type, or null for any other. */
const idsKeyPrefixFor = (recordType: string): string | null =>
  recordType === VO2_RECORD_TYPE
    ? VO2_IDS_KEY_PREFIX
    : recordType === 'MindfulnessSession'
      ? MINDFULNESS_IDS_PREFIX
      : bodyIdsKeyPrefixFor(recordType);

/**
 * The body and VO2 max record types this app may still delete. Deleting needs
 * the type's write permission, which someone who never turned that switch on
 * has not given; trying anyway would throw and report the whole removal as
 * partial. A type without it holds nothing this app can remove.
 */
const bodyTypesWithWriteAccess = async (): Promise<
  (typeof OPT_IN_RECORD_TYPES)[number][]
> => {
  try {
    const granted: GrantedPermission[] = await getGrantedPermissions();
    return OPT_IN_RECORD_TYPES.filter((type) =>
      granted.some((p) => p.recordType === type && p.accessType === 'write')
    );
  } catch {
    return [...OPT_IN_RECORD_TYPES];
  }
};

/**
 * Delete records SparkyFitness wrote to Health Connect. `range` null = full purge
 * (all time) — also turns writeback off, a true rollback; a date range removes just
 * that window and leaves writeback on. Health Connect only lets an app delete records
 * it authored (by dataOrigin), so other apps' and manual data are never touched, and
 * the 30-day window is read-only so historic records are reached. Clearing the tracking
 * keys is required, else change-detection would treat a later re-write as "unchanged".
 * Best-effort per record type; returns ok=false if any delete failed (partial).
 */
export const removeWrittenData = (
  range: WritebackDateRange | null
): Promise<WritebackRemovalResult> => {
  const result = writebackPhaseQueue.then(
    () => runRemoveWrittenData(range),
    () => runRemoveWrittenData(range)
  );
  writebackPhaseQueue = result.then(
    () => true,
    () => true
  );
  return result;
};

const runRemoveWrittenData = async (
  range: WritebackDateRange | null
): Promise<WritebackRemovalResult> => {
  // Toothbrushing is iOS-only (Health Connect has no record for it), so it is
  // never in this platform's WRITEBACK_METRICS; the guard narrows the type.
  const writableBodyTypes = await bodyTypesWithWriteAccess();
  // A body type without its write permission cannot be deleted here; the records
  // it may hold stay until the permission is back.
  const skippedBodyIdPrefixes = OPT_IN_RECORD_TYPES.filter(
    (type) => !writableBodyTypes.includes(type)
  ).flatMap((type) => idsKeyPrefixFor(type) ?? []);
  const recordTypes = [
    ...new Set(
      WRITEBACK_METRICS.map((m) => m.recordType).filter(
        (t): t is 'Nutrition' | 'Hydration' =>
          t === 'Nutrition' || t === 'Hydration'
      )
    ),
    // Body measurements (#2465). Health Connect deletes only this app's own
    // records, so other apps' and hand-entered body data stay.
    ...writableBodyTypes,
  ];
  const filter = range
    ? {
        operator: 'between' as const,
        startTime: dayStartInstant(range.from),
        endTime: dayEndInstant(range.to),
      }
    : { operator: 'before' as const, endTime: new Date().toISOString() };

  // Exercise write-back writes sessions plus energy and distance records.
  const exerciseRemoved = WRITEBACK_METRICS.some((m) => m.id === 'exercise')
    ? await removeExerciseData(filter)
    : true;
  let ok = exerciseRemoved;
  const failedBodyIdPrefixes: string[] = [];
  for (const recordType of recordTypes) {
    try {
      await deleteRecordsByTimeRange(recordType, filter);
    } catch (error) {
      ok = false;
      const bodyPrefix = idsKeyPrefixFor(recordType);
      if (bodyPrefix) failedBodyIdPrefixes.push(bodyPrefix);
      addLog(
        `[Writeback] Failed to delete ${recordType} records: ${message(error)}`,
        'ERROR'
      );
    }
  }

  const keys = await AsyncStorage.getAllKeys();
  // When removing written workouts failed, keep their per-day id lists: they
  // are what the next sync deletes before rewriting a day, so dropping them
  // would leave the surviving records beside new copies. Signatures are still
  // cleared, so that sync re-checks the day. Body measurements follow the same
  // rule per record type: a type whose delete failed keeps its id lists.
  const candidates = trackingKeysToClear(keys, range);
  // Skipped body types that still have tracked records keep those lists, and the
  // removal is reported incomplete; ones that never held any are a no-op.
  const survivors = new Set(
    await keysNamingTrackedRecords(
      candidates.filter((k) =>
        skippedBodyIdPrefixes.some((prefix) => k.includes(prefix))
      ),
      (k) => AsyncStorage.getItem(k)
    )
  );
  const toClear = candidates.filter(
    (k) =>
      (exerciseRemoved || !/writebackExercise\w+Ids:/.test(k)) &&
      !failedBodyIdPrefixes.some((prefix) => k.includes(prefix)) &&
      !survivors.has(k)
  );
  if (toClear.length > 0) await AsyncStorage.multiRemove(toClear);

  if (!range) {
    await Promise.all(
      WRITEBACK_METRICS.map((m) => saveHealthPreference(m.preferenceKey, false))
    );
    // Nothing written is left, so the daily totals stop filtering for it.
    if (ok) await saveHealthPreference(EXERCISE_FILTER_OWN_PREF, false);
  }

  addLog(
    `[Writeback] Removed SparkyFitness data from Health Connect (${range ? `${range.from}..${range.to}` : 'all time'})`,
    'INFO'
  );
  return { ok: ok && survivors.size === 0 };
};
