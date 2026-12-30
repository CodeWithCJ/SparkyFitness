import {
  HEALTH_METRICS,
  metricReadKind,
  type HealthMetric,
} from '../../HealthMetrics';
import type {
  AggregatedHealthRecord,
  HealthMetricStates,
  MetricConfig,
  ReadResult,
  SyncResult,
  TransformOutput,
  TransformedRecord,
} from '../../types/healthRecords';
import * as api from '../api/healthDataApi';
import type { HealthDataPayload } from '../api/healthDataApi';
import { runWriteback } from '../writeback';
import { markEnrichedSessions } from './enrichedSessionCache';
import { addLog } from '../LogService';
import { aggregateByDay } from './dataAggregation';
import { serverSupportsPerRecordWater } from '../api/measurementsApi';
import {
  runTasksWithConcurrency,
  TimeoutError,
  withTimeout,
} from '../../utils/concurrency';
import {
  createTelemetryRunContext,
  FOREGROUND_TELEMETRY_BUDGET,
  type TelemetryRunContext,
} from './telemetryBudget';
import { queryClient } from '../../hooks/queryClient';
import { createSerialQueue } from '../../utils/serialQueue';
import {
  glucoseSamplesQueryKeyRoot,
  glucoseContextQueryKeyRoot,
  dailyScoresRootQueryKey,
  zone2TrendRootQueryKey,
} from '../../hooks/queryKeys';
import {
  syncAllDayHeartRate,
  syncAllDayGlucose,
  syncAllDaySteps,
} from './heartRateSamplesSync';
import { getActiveServerConfigId } from '../storage';
import { healthImportAccount } from './writebackAccount';
import { filterConsentedMetrics } from './importConsent';
import {
  alignToLocalDayStart,
  buildForegroundWindows,
  type SyncDuration,
  type SyncWindows,
} from '../../utils/syncUtils';

/**
 * Serial queue shared across foreground and background sync runs to ensure that
 * sample collection, server upload, and cursor commits never interleave.
 */
export const runSerializedSync = createSerialQueue();

const METRIC_FETCH_CONCURRENCY = 3;
const METRIC_TIMEOUT_MS = 60_000; // 60s per metric query

/**
 * Platform read capabilities the sync engine runs against. Implemented once per
 * platform (healthconnect/provider.ts, healthkit/provider.ts).
 *
 * Capability contract: the day-bucketed readers return null when the platform has
 * NO native read for that metric (the engine then falls back to the raw path).
 * Query failures are never null — they surface as { records, error } envelopes,
 * possibly with partial records, so the error reaches syncErrors and the sync
 * cursor holds.
 */
export interface HealthReadProvider {
  /** Day-bucketed per-day cumulative totals (steps, calories, distance, ...). */
  readCumulativeByDay(
    metric: HealthMetric,
    startDate: Date,
    endDate: Date
  ): Promise<ReadResult<AggregatedHealthRecord> | null>;
  /** Day-bucketed min/max/avg records, already transformed AND day-aggregated. */
  readMinMaxAvgByDay(
    metric: MetricConfig,
    startDate: Date,
    endDate: Date
  ): Promise<ReadResult<TransformedRecord> | null>;
  /** Raw record read for one record type. */
  readRaw(
    recordType: string,
    startDate: Date,
    endDate: Date,
    telemetry?: TelemetryRunContext,
    runId?: number
  ): Promise<ReadResult>;
  /** Steps per minute, totalled across sources by the platform (Strain's
   *  brisk walking credit). Failures are `{ error }`, never a throw. */
  readStepsPerMinute?(
    startDate: Date,
    endDate: Date
  ): Promise<ReadResult<{ t: string; steps: number }>>;
  /** Earliest stored sample for the metric across all history (history-import
   *  floor probe). No data = { records: [] }; failures = { error }, never null. */
  readEarliestRecord?(
    metric: HealthMetric
  ): Promise<ReadResult<{ startTime: string }>>;
  /** Platform massaging of non-empty raw reads before transform (Android enriches
   *  ExerciseSession; iOS pre-aggregates SleepSession). */
  postProcessRaw(
    metric: HealthMetric,
    records: unknown[],
    telemetry: TelemetryRunContext,
    importScope?: string
  ): Promise<unknown[]>;
  /** Interactive-run preparation with no deadline, run before the timed metric
   *  reads. Android resolves per-session route-consent dialogs here — a dialog
   *  waits on the user, so inside the per-metric timeout it would fail the
   *  whole sync. */
  prepareInteractiveRead?(
    metrics: HealthMetric[],
    windows: SyncWindows,
    telemetry?: TelemetryRunContext
  ): Promise<void>;
  /** Clears platform run-scoped state before a run's reads begin. Android uses
   *  it to reset the Health Connect reconnect attempt, so "reconnect once" is
   *  once per sync rather than once per app process. Synchronous and
   *  non-throwing: it must never be able to fail a sync. Returns runId when tracked. */
  beginRun?(configId?: string | null): number | void;
  /** Discards staged water deletion tokens/anchors when the water read fails or times out. */
  cancelWaterDeletionRun?(runId?: number): void;
  /** Commits staged cursor/token state after a successful upload. */
  commitRun?(runId?: number): Promise<void>;
  /** Platform transform tables (record shapes and timezone metadata differ). */
  transform(records: unknown[], metric: MetricConfig): TransformOutput[];
}

export interface MetricSyncOutcome {
  metric: HealthMetric;
  status: 'fulfilled' | 'rejected' | 'skipped';
  /** May be non-empty alongside an error (partial reads still sync). */
  data: HealthDataPayload;
  error?: string;
  /** Set when the read hit its per-metric timeout (status 'rejected'). */
  timedOut?: boolean;
}

interface CollectedMetric {
  data: HealthDataPayload;
  error?: string;
}

const finishTransform = (
  provider: HealthReadProvider,
  metric: HealthMetric,
  records: unknown[],
  error: string | undefined,
  waterFallbackToSum: boolean,
  runId?: number
): CollectedMetric => {
  // The transform preserves each pre-aggregated record's own `type` (cumulative reads
  // emit e.g. 'total_calories' while the metric config may carry a different type).
  const transformed = provider.transform(records, metric);

  // Hydration ships as individual records only to servers that upsert them by
  // source_id; older servers SET the day total per record (last drink would
  // win), so against those the day-aggregate 'sum' payload is restored.
  const strategy =
    metric.aggregationStrategy ??
    (waterFallbackToSum && metric.type === 'water' ? 'sum' : undefined);

  if (strategy) {
    // If the legacy sum fallback discards tombstones, do not advance the deletion
    // cursor past them so they can be synced when per-record capability is restored.
    if (waterFallbackToSum && metric.type === 'water') {
      const hadDeletedRecords = transformed.some(
        (r) => 'deleted' in r && (r as { deleted?: boolean }).deleted === true
      );
      if (hadDeletedRecords) {
        provider.cancelWaterDeletionRun?.(runId);
      }
    }

    // Exclude deletion entries from aggregateByDay: deletions lack date/value and
    // older servers do not support per-record water deletions (Thread 7).
    const numericRecords = transformed.filter(
      (r) => !('deleted' in r && (r as { deleted?: boolean }).deleted === true)
    );
    const aggregated = aggregateByDay(
      numericRecords as TransformedRecord[],
      metric.type,
      metric.unit,
      strategy
    );
    return { data: aggregated as HealthDataPayload, error };
  }

  return { data: transformed as HealthDataPayload, error };
};

const collectMetric = async (
  provider: HealthReadProvider,
  metric: HealthMetric,
  windows: SyncWindows,
  waterFallbackToSum: boolean,
  telemetry: TelemetryRunContext,
  runId?: number,
  importScope?: string
): Promise<CollectedMetric> => {
  const readKind = metricReadKind(metric);

  // Day-bucketed cumulative totals use the day-aligned window: they emit per-day
  // values, and a partial-day window would overwrite full-day server values.
  if (readKind === 'cumulative-day') {
    const result = await provider.readCumulativeByDay(
      metric,
      windows.aggregatedStart,
      windows.end
    );
    if (result) {
      return finishTransform(
        provider,
        metric,
        result.records,
        result.error,
        waterFallbackToSum,
        runId
      );
    }
    // null = capability missing on this platform → raw path below.
  }

  if (readKind === 'min-max-avg-day') {
    const statsResult = await provider.readMinMaxAvgByDay(
      metric,
      windows.aggregatedStart,
      windows.end
    );
    if (statsResult) {
      // Already transformed and day-aggregated — must bypass transform AND the
      // aggregateByDay tail, which would re-aggregate min-of-{min,max,avg} under
      // the same type names.
      return {
        data: statsResult.records as HealthDataPayload,
        error: statsResult.error,
      };
    }
    // null = no verified native spec → raw sample path with the ORIGINAL window.
  }

  // Raw path. Metrics logged after the fact (Nutrition) widen to a day-aligned
  // rolling lookback, unless the requested window already reaches further back.
  const rawStart = metric.rollingLookbackDays
    ? new Date(
        Math.min(
          windows.sessionStart.getTime(),
          alignToLocalDayStart(
            new Date(
              windows.end.getTime() -
                metric.rollingLookbackDays * 24 * 60 * 60 * 1000
            )
          ).getTime()
        )
      )
    : windows.sessionStart;

  // Day-aggregated payloads (aggregationStrategy metrics and the water day-sum
  // fallback) land as full-day SETs on the receiving server, so their reads
  // must cover complete local days: the background sessionStart
  // (lastSynced − 6h) can fall mid-day, and aggregating that slice would
  // replace the server's real full-day values with partial-window ones
  // (e.g. heart_rate_min losing the overnight low).
  //
  // Workouts need the same: the server replaces a source's workouts for every
  // day an upload touches, keeping only the ones re-sent. A window that starts
  // mid-day would send just the newer workouts of that day and the server would
  // delete the earlier ones (a morning workout vanished after an afternoon
  // background sync).
  const readStart =
    metric.aggregationStrategy != null ||
    (waterFallbackToSum && metric.type === 'water')
      ? windows.aggregatedStart
      : metric.id === 'exerciseSession'
        ? new Date(
            Math.min(windows.aggregatedStart.getTime(), rawStart.getTime())
          )
        : rawStart;

  const result =
    runId !== undefined
      ? await provider.readRaw(
          metric.recordType,
          readStart,
          windows.end,
          telemetry,
          runId
        )
      : await provider.readRaw(
          metric.recordType,
          readStart,
          windows.end,
          telemetry
        );
  const rawRecords = result.records;

  if (!rawRecords || rawRecords.length === 0) {
    return { data: [], error: result.error };
  }

  const processed = await provider.postProcessRaw(
    metric,
    rawRecords,
    telemetry,
    importScope
  );
  return finishTransform(
    provider,
    metric,
    processed,
    result.error,
    waterFallbackToSum,
    runId
  );
};

/**
 * Reads, transforms, and day-aggregates the given metrics (pool of 3, 60s
 * per-metric timeout; a timeout stops starting further metrics, marking them
 * 'skipped').
 * Pure collection: no cursor, upload, or writeback concerns — shells own those,
 * along with all user-facing log phrasing for the outcomes.
 *
 * `opts.telemetry` is required: it carries the per-run workout-telemetry budget
 * and whether UI may be shown. See telemetryBudget.ts.
 */
export const collectHealthData = async (
  provider: HealthReadProvider,
  metrics: HealthMetric[],
  windows: SyncWindows,
  opts: {
    timeoutLabelPrefix: string;
    timeoutMs?: number;
    telemetry: TelemetryRunContext;
    /** Verified import key prefix shared by water cursors and sleep preferences. */
    configId?: string | null;
    runId?: number;
    current?: () => boolean;
  }
): Promise<MetricSyncOutcome[]> => {
  // Required, not defaulted: an omitted context used to fall back to the
  // unbounded interactive shape, which is exactly how runForegroundSync ended
  // up enriching every workout in a 365-day window on every sync (#2191).
  // Every run shell must state its own policy.
  const telemetry = opts.telemetry;

  const runId =
    opts.runId ??
    (typeof provider.beginRun === 'function'
      ? (provider.beginRun(opts.configId) ?? undefined)
      : undefined);

  // Probed once per run, and only when a per-record water metric is enabled.
  const waterFallbackToSum = metrics.some(
    (m) => m.type === 'water' && !m.aggregationStrategy
  )
    ? !(await serverSupportsPerRecordWater())
    : false;

  // A server built before medication sync creates a custom measurement category
  // for an unknown record type and rejects the records, so the medication metric
  // is sent only when the server says it knows the type. The run's cursor still
  // advances, so after the server is updated use Import Full History to fill the
  // gap.
  let runMetrics = metrics;
  if (metrics.some((m) => m.recordType === 'MedicationSync')) {
    if (!(await api.serverSupportsMedicationSync())) {
      addLog(
        '[HealthSync] Server does not support imported medications; skipping the medication sync until it is updated.',
        'WARNING'
      );
      runMetrics = metrics.filter((m) => m.recordType !== 'MedicationSync');
    }
  }

  const results = await runTasksWithConcurrency(
    runMetrics,
    METRIC_FETCH_CONCURRENCY,
    (metric) => {
      if (opts.current && !opts.current())
        return Promise.reject(new Error('Health sync cancelled'));
      return withTimeout(
        collectMetric(
          provider,
          metric,
          windows,
          waterFallbackToSum,
          telemetry,
          runId,
          opts.configId ?? undefined
        ),
        opts.timeoutMs ?? METRIC_TIMEOUT_MS,
        `${opts.timeoutLabelPrefix} for ${metric.recordType}`
      );
    },
    {
      stopOnError: (error) => error instanceof TimeoutError,
    }
  );

  const outcomes = results.map((result, index) => {
    const metric = runMetrics[index];

    if (result.status === 'skipped') {
      return {
        metric,
        status: 'skipped' as const,
        data: [],
        error: 'Skipped because an earlier metric query timed out.',
      };
    }

    if (result.status === 'fulfilled') {
      return {
        metric,
        status: 'fulfilled' as const,
        data: result.value.data,
        error: result.value.error,
      };
    }

    const message =
      result.reason instanceof Error
        ? result.reason.message
        : String(result.reason);
    return {
      metric,
      status: 'rejected' as const,
      data: [],
      error: message,
      ...(result.reason instanceof TimeoutError ? { timedOut: true } : {}),
    };
  });

  // If a water metric read was rejected or timed out, cancel staged deletion tokens
  // so timed-out or failed reads can never advance the sync cursor
  const waterFailed = outcomes.some(
    (o) => o.metric.type === 'water' && o.status !== 'fulfilled'
  );
  if (waterFailed) {
    provider.cancelWaterDeletionRun?.(runId);
  }

  return outcomes;
};

/**
 * Record types whose reads stage telemetry keys into the run context.
 *
 * Kept as data rather than a provider flag because both platform providers
 * stage from exactly one metric each, and the shells need the answer from the
 * outcome list alone.
 */
const TELEMETRY_STAGING_RECORD_TYPES = new Set(['ExerciseSession', 'Workout']);

/**
 * Whether the run's staged telemetry keys are safe to commit.
 *
 * Sessions are staged one at a time *during* the session read, before that
 * metric's outcome is known. METRIC_TIMEOUT_MS is non-cancelling, so a session
 * read that times out (or that rejects, as enrichment does when a batch task
 * fails) keeps running and keeps staging, while its records never reach
 * `allTransformedData`. Committing on upload success alone would then mark
 * sessions collected that the server never received — permanently, since the
 * cache has no expiry and the next sync re-sends them summary-only.
 *
 * Evaluated from the settled outcome list rather than inside the read, so a
 * late-completing timed-out task cannot confirm itself after the fact.
 */
export const sessionTelemetryOutcomesUsable = (
  outcomes: MetricSyncOutcome[]
): boolean =>
  outcomes
    .filter((outcome) =>
      TELEMETRY_STAGING_RECORD_TYPES.has(outcome.metric.recordType)
    )
    .every((outcome) => outcome.status === 'fulfilled');

export interface ForegroundSyncOptions {
  /** Log-message prefix, e.g. '[HealthConnectService]'. */
  logTag: string;
  /** Returned when there is nothing to upload (pinned per-platform wording). */
  emptyMessage: string;
  /** Timeout label prefix, e.g. 'Health Connect query'. */
  timeoutLabelPrefix: string;
  /**
   * Re-collect workout telemetry for sessions the reuse cache already holds,
   * for this run only. Set by the user's explicit "re-send workout details"
   * choice on the manual sync; automatic runs leave it off. See
   * TelemetryRunContext.force for why this is a run flag and not a cache wipe.
   */
  forceTelemetry?: boolean;
}

/** The detached all-day heart rate phase of the last foreground sync, if still running. */
let allDayHeartRateInFlight: Promise<void> | null = null;
/**
 * The phase of the latest sync that found one already running. It starts when
 * that one settles, so a sync is never left without its upload (for example
 * one for a newly signed-in account while the previous account's phase was
 * stopping). Only the latest is kept: it covers the same or a newer range.
 */
let allDayHeartRateQueued: (() => Promise<void>) | null = null;

const runAllDayHeartRatePhase = (phase: () => Promise<void>): void => {
  if (allDayHeartRateInFlight) {
    allDayHeartRateQueued = phase;
    return;
  }
  allDayHeartRateInFlight = (async () => {
    try {
      await phase();
    } finally {
      const next = allDayHeartRateQueued;
      allDayHeartRateQueued = null;
      allDayHeartRateInFlight = null;
      // Started in the same turn, so allDayHeartRateSettled() never sees a gap.
      if (next) runAllDayHeartRatePhase(next);
    }
  })();
};

/**
 * Settles once no all-day heart rate phase is running. The phase is detached
 * from `runForegroundSync`, so anything that must see its result, or must not
 * see one left over from an earlier sync (tests), waits on this.
 */
export const allDayHeartRateSettled = async (): Promise<void> => {
  while (allDayHeartRateInFlight) await allDayHeartRateInFlight;
};

/**
 * The shared foreground sync flow: windows → collect → writeback (isolated) →
 * upload → SyncResult, then the all-day heart rate phase in the background.
 * The caller (useSyncHealthData) owns the sync cursor: it advances
 * lastSyncedTime only when syncErrors is empty; uploadErrors (per-record server
 * rejections) never hold the cursor.
 */
export const runForegroundSync = async (
  provider: HealthReadProvider,
  syncDuration: SyncDuration,
  healthMetricStates: HealthMetricStates,
  opts: ForegroundSyncOptions
): Promise<SyncResult> => {
  const verified = await healthImportAccount();
  if (!verified)
    return {
      success: false,
      errorCode: 'verification-failed',
      syncErrors: [],
    };
  const owner = verified;
  const initialConfigId =
    (await getActiveServerConfigId().catch(() => null)) ?? null;

  const enabledMetricStates =
    healthMetricStates && typeof healthMetricStates === 'object'
      ? healthMetricStates
      : {};
  // UI state can be stale after switching profiles or disabling a metric.
  // Only the current profile's explicit, persisted choices authorize reads.
  const metricsToSync = await filterConsentedMetrics(
    owner,
    HEALTH_METRICS.filter((metric) => enabledMetricStates[metric.stateKey])
  );
  if (!owner.current())
    return {
      success: false,
      errorCode: 'sync-cancelled',
      syncErrors: [],
    };
  const windows = buildForegroundWindows(syncDuration);

  // Interactive (a user is present to answer a route-consent dialog) but still
  // bounded: this window is the user's full configured sync range, so an
  // unbounded budget scales the per-run cost with their whole history.
  const telemetry = createTelemetryRunContext({
    importScope: owner.importKey(''),
    budget: FOREGROUND_TELEMETRY_BUDGET,
    interactive: true,
    force: opts.forceTelemetry ?? false,
  });

  // Resolve interactive route consent before entering the serial queue
  // so an unanswered consent prompt cannot block background syncs in the queue.
  if (telemetry.interactive && provider.prepareInteractiveRead) {
    await provider.prepareInteractiveRead(metricsToSync, windows, telemetry);
  }

  return runSerializedSync(async () => {
    const configId =
      (await getActiveServerConfigId().catch(() => null)) ?? null;
    if (!owner.current() || configId !== initialConfigId) {
      return {
        success: false,
        errorCode: 'sync-cancelled',
        syncErrors: [],
      };
    }

    // The account this sync is for, verified upon entering the queue. The
    // detached all-day heart rate phase uploads only to it, so an account change
    // during the sync can never send this sync's readings to the next account.
    const account = { ...owner.serverConfig, current: owner.current };

    const runId =
      typeof provider.beginRun === 'function'
        ? (provider.beginRun(owner.importKey('')) ?? undefined)
        : undefined;

    const allTransformedData: HealthDataPayload = [];
    const syncErrors: { type: string; error: string }[] = [];
    let telemetryUsable = false;

    try {
      const outcomes = await collectHealthData(
        provider,
        metricsToSync,
        windows,
        {
          timeoutLabelPrefix: opts.timeoutLabelPrefix,
          telemetry,
          current: owner.current,
          configId: owner.importKey(''),
          runId,
        }
      );

      // Decided here, from the settled outcomes, and used for both drain sites
      // below.
      telemetryUsable = sessionTelemetryOutcomesUsable(outcomes);

      for (const outcome of outcomes) {
        const type = outcome.metric.recordType;

        if (outcome.status === 'skipped') {
          addLog(
            `${opts.logTag} Skipping ${type}: ${outcome.error}`,
            'WARNING'
          );
          syncErrors.push({ type, error: outcome.error ?? 'Skipped' });
          continue;
        }

        if (outcome.status === 'rejected') {
          addLog(
            `${opts.logTag} Error processing ${type}: ${outcome.error}`,
            'ERROR'
          );
          syncErrors.push({ type, error: outcome.error ?? 'Unknown error' });
          continue;
        }

        if (outcome.data.length > 0) {
          allTransformedData.push(...outcome.data);
        }
        if (outcome.error) {
          syncErrors.push({ type, error: outcome.error });
        }
      }

      if (!owner.current())
        return {
          success: false,
          errorCode: 'sync-cancelled',
          syncErrors,
        };

      // Outbound phase: SparkyFitness diary → OS health store. Runs before the inbound
      // result is returned, in its own try/catch so a writeback failure never affects
      // the inbound sync outcome.
      try {
        await runWriteback();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        addLog(`${opts.logTag} Writeback phase failed: ${message}`, 'ERROR');
      }

      const result = await uploadInbound();
      if (!owner.current())
        return {
          success: false,
          errorCode: 'sync-cancelled',
          syncErrors,
        };
      // Started after the main upload and not awaited: this best-effort phase
      // (several window reads, each with its own timeout) must neither delay the
      // upload nor keep the sync pending past the sync-on-open watchdog.
      startAllDaySamplesPhase();
      return result.success && metricsToSync.length > 0
        ? { ...result, importScope: owner.importKey('') }
        : result;
    } finally {
      if (runId != null) {
        provider.cancelWaterDeletionRun?.(runId);
      }
    }

    async function uploadInbound(): Promise<SyncResult> {
      const currentConfigId = await getActiveServerConfigId();
      if (!owner.current() || currentConfigId !== configId) {
        provider.cancelWaterDeletionRun?.(runId);
        return {
          success: false,
          errorCode: 'sync-cancelled',
          syncErrors,
        };
      }

      if (allTransformedData.length > 0) {
        try {
          const apiResponse = await api.syncHealthData(
            allTransformedData,
            owner
          );

          // Commit the telemetry reuse cache only on a fully accepted upload; see
          // the invariant on markEnrichedSessions. Per-record rejections carry no
          // usable record identity (RecordSyncError.entry is an opaque echo), so
          // there is no way to commit just the accepted subset — a partial
          // rejection leaves the whole run's staging undrained and the next sync
          // re-collects. Wasteful when an unrelated record is the one rejected,
          // but the alternative silently strips telemetry from the rejected one.
          if ((apiResponse?.recordErrors?.length ?? 0) === 0) {
            if (telemetryUsable) {
              await markEnrichedSessions(
                telemetry.importScope,
                telemetry.drainCollected()
              );
            }
            await provider.commitRun?.(runId);
          }
          return {
            success: true,
            apiResponse,
            syncErrors,
            uploadErrors: apiResponse?.recordErrors ?? [],
          };
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          addLog(
            `${opts.logTag} Error sending data to server: ${message}`,
            'ERROR'
          );
          return { success: false, error: message, syncErrors };
        }
      }

      // A run that legitimately found no new records still commits what it read.
      // Still gated: an empty payload is also what a timed-out session read leaves
      // behind when it was the only metric with data, and those staged keys belong
      // to sessions the server never saw.
      if (telemetryUsable) {
        await markEnrichedSessions(
          telemetry.importScope,
          telemetry.drainCollected()
        );
      }
      await provider.commitRun?.(runId);
      return { success: true, message: opts.emptyMessage, syncErrors };
    }

    function startAllDaySamplesPhase(): void {
      // Passive heart rate and glucose readings for report timelines. Each
      // follows its existing metric toggle and is isolated like writeback:
      // a failure is logged, never added to syncErrors, and re-sent by the next run
      // since each upload replaces its own window. One run at a time: a sync that
      // finds the previous phase still going queues its own to start after it.
      const heartRateEnabled = metricsToSync.some(
        (metric) => metric.recordType === 'HeartRate'
      );
      const glucoseEnabled = metricsToSync.some(
        (metric) => metric.recordType === 'BloodGlucose'
      );
      const stepsEnabled =
        typeof provider.readStepsPerMinute === 'function' &&
        metricsToSync.some((metric) => metric.recordType === 'Steps');
      if (!heartRateEnabled && !glucoseEnabled && !stepsEnabled) {
        return;
      }
      if (!owner.current()) return;
      if (allDayHeartRateInFlight) {
        addLog(
          `${opts.logTag} All-day readings queued behind the last sync's upload`,
          'DEBUG'
        );
      }
      runAllDayHeartRatePhase(async () => {
        try {
          if (!owner.current()) return;
          const heartRate = heartRateEnabled
            ? await syncAllDayHeartRate(
                provider,
                account,
                windows.aggregatedStart,
                windows.end,
                telemetry,
                opts.logTag
              )
            : { samplesUploaded: 0 };
          if (glucoseEnabled) {
            const glucose = await syncAllDayGlucose(
              provider,
              account,
              windows.aggregatedStart,
              windows.end,
              telemetry,
              opts.logTag
            );
            if (glucose.samplesUploaded > 0) {
              // This phase finishes after the main sync's cache refresh. Refresh
              // again so an already-open chart does not keep an empty first read.
              void queryClient.invalidateQueries({
                queryKey: glucoseSamplesQueryKeyRoot,
              });
              void queryClient.invalidateQueries({
                queryKey: glucoseContextQueryKeyRoot,
              });
            }
          }
          // This phase finishes after the main sync's cache refresh, and the
          // Zone 2 trend reads these readings for runs without a track. An
          // emptied window clears stored ones with no samples sent, so refresh
          // whatever the upload count says.
          void queryClient.invalidateQueries({
            queryKey: zone2TrendRootQueryKey,
          });
          if (heartRate.samplesUploaded > 0) {
            addLog(
              `${opts.logTag} Uploaded ${heartRate.samplesUploaded} all-day heart rate readings`,
              'INFO'
            );
          }
          if (stepsEnabled) {
            const steps = await syncAllDaySteps(
              provider,
              account,
              windows.aggregatedStart,
              windows.end,
              telemetry,
              opts.logTag
            );
            if (steps.samplesUploaded > 0) {
              addLog(
                `${opts.logTag} Uploaded ${steps.samplesUploaded} minutes of steps`,
                'INFO'
              );
            }
            // Strain counts these steps, and an emptied window clears stored ones
            // with no samples sent, so refresh whatever the upload count says.
            void queryClient.invalidateQueries({
              queryKey: dailyScoresRootQueryKey,
            });
          }
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          addLog(
            `${opts.logTag} All-day readings phase failed: ${message}`,
            'ERROR'
          );
        }
      });
    }
  });
};
