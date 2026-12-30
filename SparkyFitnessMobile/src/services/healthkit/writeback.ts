import { loadActiveWritebackMetrics } from '../shared/healthPermissionSets';
import {
  prepareBodyRetries,
  loadBodyRows,
  type BodyWritebackScope,
  type WritebackOutcome,
} from '../shared/bodyWritebackRecovery';
import {
  ATTEMPT_KEY,
  deleteTrackedSamples,
  pendingPrefix,
  replaceSamples,
} from './trackedSamples';
import {
  hasLegacyExports,
  recordIds as trackedIds,
} from '../shared/writebackTracking';
import {
  saveCategorySample,
  saveCorrelationSample,
  saveQuantitySample,
  authorizationStatusFor,
  type CategoryValueForIdentifier,
  type CorrelationSample,
  type QuantitySample,
  type ObjectTypeIdentifier,
  type SampleTypeIdentifierWriteable,
} from '@kingstinct/react-native-healthkit';
import {
  enqueueWriteback,
  removeTracked,
  type WritebackAccount,
} from '../shared/writebackAccount';
import { addLog } from '../LogService';
import { fetchDailySummary } from '../api/dailySummaryApi';
import { fetchWaterIntakeLog } from '../api/measurementsApi';
import { fetchOralCareSessions } from '../api/oralCareApi';
import { isSparkyOralCareProvider } from '@workspace/shared';
import { resolveCollapsedFoodEntries } from '../../utils/loggedMealCollapse';
import {
  loadHealthPreference,
  saveHealthPreference,
  HEALTH_PREFERENCE_PREFIX,
} from './preferences';
import { loadLastWritebackTime, saveLastWritebackTime } from '../storage';
import {
  foodEntryToNutrientSamples,
  waterMlToSample,
  computeWritebackDates,
  DIETARY_WRITE_IDENTIFIERS,
  DIETARY_ENERGY_IDENTIFIER,
  DIETARY_WATER_IDENTIFIER,
  type NutrientSampleDescriptor,
  type WaterSampleDescriptor,
} from './writebackMappers';
import {
  WRITEBACK_METRICS,
  type WritebackMetric,
  type WritebackDateRange,
  type WritebackRemovalResult,
} from '../../WritebackMetrics';
import { getMealTypeLabel } from '../../constants/meals';
import i18n from '../../localization/i18n';
import { runTasksInBatches } from '../../utils/concurrency';
import {
  WORKOUT_TYPE,
  deleteTrackedExercise,
  writeExerciseForDate,
} from './exerciseWriteback';
import { loadExerciseWritebackContext } from '../shared/exerciseWritebackContext';
import { BODY_WRITEBACK_METADATA_KEY } from '../shared/bodyWriteback';
import {
  HEALTHKIT_BODY_IDENTIFIERS,
  bodyIdentifierFor,
  bodyUuidsKeyPrefixFor,
  isHealthKitBodyMetric,
  writeBodyMetricForDate,
} from './bodyWriteback';
import {
  VO2_IDENTIFIER,
  VO2_UUIDS_KEY_PREFIX,
  writeVo2MaxForDate,
} from './vo2Writeback';
import {
  vo2SeriesByDay,
  VO2_WRITEBACK_METADATA_KEY,
} from '../shared/vo2Writeback';
import { fetchRunEstimates } from '../api/reportsApi';
import type { CheckInMeasurementRange } from '../../types/measurements';

type DailySummary = Awaited<ReturnType<typeof fetchDailySummary>>;

// Orchestrates the outbound phase: SparkyFitness diary → HealthKit. Reads the daily
// summary once per date, maps the manually-logged entries to HealthKit samples, and
// replaces the previous run's records (delete-then-save). Nutrition is written as one
// HKCorrelationTypeIdentifierFood per food entry so it appears grouped in Apple Health;
// hydration is a single DietaryWater sample per day. iOS only; Android uses
// healthconnect/writeback.ts via the top-level ./writeback shim.

// HKCorrelationTypeIdentifierFood — the grouped "one food" record. Also doubles as the
// tracked-UUID map key for the correlation objects themselves (deleteObjects is scoped
// to one type, so we delete the correlation UUIDs under this key too).
const FOOD_CORRELATION_TYPE = 'HKCorrelationTypeIdentifierFood' as const;

// Each date's writeback is independent (its own per-day range delete + save), so we run
// them with bounded concurrency to shrink wall-clock under iOS's time-boxed background
// task. Matches METRIC_FETCH_CONCURRENCY in the sync orchestrator — enough overlap to
// hide network latency without flooding HealthKit/the server with parallel work.
const WRITEBACK_DATE_CONCURRENCY = 3;

// HKAuthorizationStatus.sharingAuthorized. HealthKit reliably reports SHARE/write
// status (only READ status is hidden), so this is the iOS analogue of Android's
// getGrantedPermissions(). We compare against the literal so the enum need not be in
// the test mock.
const SHARING_AUTHORIZED = 2;

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isAuthorized = (type: ObjectTypeIdentifier): boolean =>
  authorizationStatusFor(type) === SHARING_AUTHORIZED;

// HealthKit has no clientRecordId, so dedup tracks each saved sample's UUID. Keys
// mirror Android's scheme (one per recordType per date), under the @HealthKit prefix
// (these helpers come from healthkit/preferences).
const nutritionUuidsKey = (date: string): string =>
  `writebackNutritionUuids:${date}`;
const hydrationUuidsKey = (date: string): string =>
  `writebackHydrationUuids:${date}`;
const nutritionSigKey = (date: string): string =>
  `writebackNutritionSig:${date}`;
const hydrationSigKey = (date: string): string =>
  `writebackHydrationSig:${date}`;
const toothbrushingUuidsKey = (date: string): string =>
  `writebackToothbrushingUuids:${date}`;
const toothbrushingSigKey = (date: string): string =>
  `writebackToothbrushingSig:${date}`;

// Apple Health's toothbrushing type (#1862). Its value is always "not applicable";
// the sample's start and end carry the brush.
const TOOTHBRUSHING_IDENTIFIER =
  'HKCategoryTypeIdentifierToothbrushingEvent' as const;
const TOOTHBRUSHING_NOT_APPLICABLE = 0 as CategoryValueForIdentifier<
  typeof TOOTHBRUSHING_IDENTIFIER
>;

// Order-independent djb2 content signature (shared formula with Android), so an
// unchanged day can be skipped without any HealthKit writes. Excludes UUID/version —
// those change every run and would defeat the skip.
const hashString = (value: string): string => {
  let h = 5381;
  for (let i = 0; i < value.length; i += 1)
    h = ((h << 5) + h + value.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

// A tag for the SHAPE of what we write into HealthKit (not the diary content). Mixed into
// the content signature below so that changing what metadata we attach — e.g. adding the
// Meal label — invalidates every stored signature and triggers a one-time rewrite of
// already-written days. Bump (change the string) on any future write-shape change.
const NUTRITION_WRITE_SCHEMA = 'sample-meal-label';

const nutritionSignature = (
  descriptors: NutrientSampleDescriptor[]
): string => {
  const projections = descriptors
    .map((d) =>
      JSON.stringify({
        name: d.name,
        mealType: d.mealType,
        start: d.start.toISOString(),
        end: d.end.toISOString(),
        samples: d.samples
          .map((s) => ({
            quantityType: s.quantityType,
            unit: s.unit,
            quantity: s.quantity,
          }))
          .sort((a, b) => a.quantityType.localeCompare(b.quantityType)),
      })
    )
    .sort();
  return hashString([NUTRITION_WRITE_SCHEMA, ...projections].join('|'));
};

// #1939: order-independent over N per-entry samples (plus at most one
// synthetic food-remainder sample), not a single day total.
const hydrationSignature = (descriptors: WaterSampleDescriptor[]): string => {
  const projections = descriptors
    .map((d) =>
      JSON.stringify({
        identifier: d.identifier,
        unit: d.unit,
        quantity: d.quantity,
        start: d.start.toISOString(),
        end: d.end.toISOString(),
      })
    )
    .sort();
  return hashString(projections.join('|'));
};

// Delete every tracked UUID, grouped by its HealthKit type (deleteObjects is scoped to
// one type per call). Explicit removal attempts every type. During replacement,
// keep denied nutrients separate so they never block the authorized samples.
const deleteTrackedByType = async (
  account: WritebackAccount,
  tracked: Record<string, string[]>
): Promise<Record<string, string[]>> => {
  const failed: Record<string, string[]> = {};
  for (const [type, uuids] of Object.entries(tracked)) {
    if (uuids.length === 0) continue;
    try {
      account.check();
      await deleteTrackedSamples(
        account,
        type as SampleTypeIdentifierWriteable,
        uuids
      );
    } catch (error) {
      addLog(
        `[Writeback] Failed to delete ${uuids.length} ${type} record(s): ${message(error)}`,
        'WARNING'
      );
      failed[type] = uuids; // remember so a later run can retry — never orphan a sample
    }
  }
  return failed;
};

// Save one Food correlation. Returns the saved CorrelationSample (carrying the
// correlation UUID + the contained samples' UUIDs) or undefined on failure/undefined
// result — the caller treats undefined as a failed write.
const saveFoodCorrelation = async (
  account: WritebackAccount,
  descriptor: NutrientSampleDescriptor,
  version: number,
  marker: string
): Promise<CorrelationSample | undefined> => {
  // HKFoodType surfaces the food name in Apple Health; Meal is a custom metadata key
  // (HealthKit has no standard meal field) that mirrors how MyFitnessPal labels its
  // entries by meal type; the version is a traceability marker (no clientRecordId on iOS).
  // The same dict is stamped onto BOTH the correlation AND every contained sample: Apple
  // Health's per-nutrient detail view reads the quantity sample's own metadata, not the
  // parent correlation's, so correlation-only metadata never surfaces in the UI.
  const metadata: Record<string, string | number> = {
    HKFoodType: descriptor.name,
    SparkyWritebackVersion: version,
    [ATTEMPT_KEY]: marker,
  };
  const mealKey = descriptor.mealType?.toLowerCase();
  const mealLabel =
    mealKey === 'breakfast'
      ? i18n.t('mealTypes.breakfast', { defaultValue: 'Breakfast' })
      : mealKey === 'lunch'
        ? i18n.t('mealTypes.lunch', { defaultValue: 'Lunch' })
        : mealKey === 'snacks' || mealKey === 'snack'
          ? i18n.t('mealTypes.snacks', { defaultValue: 'Snacks' })
          : mealKey === 'dinner'
            ? i18n.t('mealTypes.dinner', { defaultValue: 'Dinner' })
            : mealKey === 'other'
              ? i18n.t('mealTypes.other', { defaultValue: 'Other' })
              : descriptor.mealType
                ? getMealTypeLabel(descriptor.mealType)
                : '';
  if (mealLabel) metadata.Meal = mealLabel;
  const samples = descriptor.samples.map((sample) => ({ ...sample, metadata }));
  try {
    account.check();
    const result = await saveCorrelationSample(
      FOOD_CORRELATION_TYPE,
      samples,
      descriptor.start,
      descriptor.end,
      metadata
    );
    if (!result) {
      addLog(
        `[Writeback] saveCorrelationSample returned undefined for "${descriptor.name}"`,
        'WARNING'
      );
    }
    return result;
  } catch (error) {
    addLog(
      `[Writeback] Failed to save food "${descriptor.name}": ${message(error)}`,
      'ERROR'
    );
    return undefined;
  }
};

const saveWaterSample = async (
  account: WritebackAccount,
  descriptor: WaterSampleDescriptor,
  version: number,
  marker: string
): Promise<QuantitySample | undefined> => {
  try {
    account.check();
    const result = await saveQuantitySample(
      descriptor.identifier,
      descriptor.unit,
      descriptor.quantity,
      descriptor.start,
      descriptor.end,
      { SparkyWritebackVersion: version, [ATTEMPT_KEY]: marker }
    );
    if (!result) {
      addLog(
        '[Writeback] saveQuantitySample returned undefined for water',
        'WARNING'
      );
    }
    return result;
  } catch (error) {
    addLog(`[Writeback] Failed to save water: ${message(error)}`, 'ERROR');
    return undefined;
  }
};

const writeNutritionForDate = async (
  account: WritebackAccount,
  date: string,
  summary: DailySummary,
  version: number
): Promise<void> => {
  if (await hasLegacyExports(HEALTH_PREFERENCE_PREFIX, nutritionUuidsKey(date)))
    return;
  const entries = await resolveCollapsedFoodEntries(date, summary.foodEntries);

  // A user can authorize energy but deny, say, sodium. A correlation containing an
  // unauthorized sample fails the WHOLE correlation, so filter each entry's samples to
  // authorized types — dropping only the denied nutrient, never the food entry.
  const authorized = new Set<string>(
    DIETARY_WRITE_IDENTIFIERS.filter((t) => isAuthorized(t))
  );

  // Only write entries that originated in Sparky. Entries with a `source` were imported
  // from a provider — re-exporting them would duplicate that provider's own data.
  const descriptors = entries
    .filter((e) => !e.source)
    .map((entry) => foodEntryToNutrientSamples(entry))
    .filter((d): d is NutrientSampleDescriptor => d !== null)
    .map((d) => ({
      ...d,
      samples: d.samples.filter((s) => authorized.has(s.quantityType)),
    }))
    .filter((d) => d.samples.length > 0);

  const signature = nutritionSignature(descriptors);
  const trackingKey = account.key(nutritionUuidsKey(date));
  const previous =
    (await loadHealthPreference<Record<string, string[]>>(trackingKey)) ?? {};
  const types = new Set<string>([FOOD_CORRELATION_TYPE]);
  for (const entry of descriptors)
    for (const sample of entry.samples) types.add(sample.quantityType);

  // A nutrient removed from the food while sharing was off can still have
  // old samples to delete when access returns, even if the food is unchanged.
  const cleanupDue = Object.keys(previous).some(
    (type) => authorized.has(type) && !types.has(type)
  );
  if (
    !cleanupDue &&
    signature ===
      (await loadHealthPreference<string>(account.key(nutritionSigKey(date))))
  ) {
    addLog(`[Writeback] Nutrition ${date}: unchanged — skipped`, 'DEBUG');
    return;
  }

  // HealthKit denies deletes for revoked quantities. Food correlations
  // have no independent share grant. Keep the denied handles through both
  // the pre-save reservation and the final save, including an empty day.
  const deferred: Record<string, string[]> = {};
  const removable: Record<string, string[]> = {};
  for (const [type, ids] of Object.entries(previous)) {
    if (type === FOOD_CORRELATION_TYPE || authorized.has(type))
      removable[type] = ids;
    else deferred[type] = ids;
  }
  await saveHealthPreference(account.key(nutritionSigKey(date)), '');
  if (Object.keys(await deleteTrackedByType(account, removable)).length)
    throw new Error('Could not remove previous nutrition samples');
  const marker = account.key(`nutrition-${date}-${version}`);
  if (descriptors.length) {
    const pending = { ...deferred };
    for (const type of types) pending[type] = [pendingPrefix + marker];
    await saveHealthPreference(trackingKey, pending);
  }
  const tracked = { ...deferred };
  for (const descriptor of descriptors) {
    const saved = await saveFoodCorrelation(
      account,
      descriptor,
      version,
      marker
    );
    if (!saved?.uuid || saved.objects.length !== descriptor.samples.length)
      throw new Error('Incomplete food correlation');
    for (const object of saved.objects) {
      const quantityType = (object as { quantityType?: string }).quantityType;
      if (!quantityType || !object.uuid)
        throw new Error('Missing nutrient handle');
      (tracked[quantityType] ??= []).push(object.uuid);
    }
    (tracked[FOOD_CORRELATION_TYPE] ??= []).push(saved.uuid);
  }
  await saveHealthPreference(trackingKey, tracked);
  await saveHealthPreference(account.key(nutritionSigKey(date)), signature);
  addLog(
    `[Writeback] Nutrition ${date}: wrote ${descriptors.length} food(s)`,
    'INFO'
  );
};

/**
 * #1939, #1557: export one real-timestamped sample per manually-logged drink,
 * plus (if the user opted in to add_food_water_to_intake) one synthetic
 * noon-anchored sample for the water folded in from logged food, which has
 * no ledger row of its own. Per-entry export makes the "only export what we
 * didn't import" guard explicit on the write side too — imported (non-manual
 * source) ledger rows are never re-exported, matching the read-side
 * isOwnRecord guard and the nutrition path's own filter.
 */
const buildHydrationDescriptors = async (
  date: string,
  summary: DailySummary
): Promise<{ descriptors: WaterSampleDescriptor[]; deferred: boolean }> => {
  const logEntries = await fetchWaterIntakeLog(date);
  const descriptors: WaterSampleDescriptor[] = [];

  for (const entry of logEntries) {
    if (entry.source !== 'manual') continue; // provider-synced — never re-export
    const loggedAt = new Date(entry.logged_at);
    if (Number.isNaN(loggedAt.getTime())) continue;
    descriptors.push({
      identifier: DIETARY_WATER_IDENTIFIER,
      unit: 'mL',
      quantity: entry.water_ml,
      start: loggedAt,
      end: loggedAt,
    });
  }

  const foodMl = summary.waterIntakeBreakdown?.food_ml ?? 0;
  let deferred = false;
  if (foodMl > 0) {
    const remainder = waterMlToSample(date, foodMl);
    if (remainder) {
      descriptors.push(remainder);
    } else {
      // Noon anchor still in the future for the synthetic remainder. Real
      // ledger rows above never defer, but the remainder's absence would
      // still understate the day, so treat the whole day as unresolved —
      // matching the pre-per-entry deferral contract exactly.
      deferred = true;
    }
  }

  return { descriptors, deferred };
};

const writeHydrationForDate = async (
  account: WritebackAccount,
  date: string,
  summary: DailySummary,
  version: number
): Promise<void> => {
  if (await hasLegacyExports(HEALTH_PREFERENCE_PREFIX, hydrationUuidsKey(date)))
    return;
  const { descriptors, deferred } = await buildHydrationDescriptors(
    date,
    summary
  );

  // Bail before the signature check: storing a signature here would make
  // every later pre-noon run report "unchanged" no matter how much the food
  // remainder moves.
  if (deferred) {
    addLog(
      `[Writeback] Hydration ${date}: deferred — noon anchor still in the future`,
      'DEBUG'
    );
    return;
  }

  const signature = hydrationSignature(descriptors);
  if (
    signature ===
    (await loadHealthPreference<string>(account.key(hydrationSigKey(date))))
  ) {
    addLog(`[Writeback] Hydration ${date}: unchanged — skipped`, 'DEBUG');
    return;
  }

  await saveHealthPreference(account.key(hydrationSigKey(date)), '');
  const marker = account.key(`hydration-${date}-${version}`);
  await replaceSamples(
    account,
    hydrationUuidsKey(date),
    DIETARY_WATER_IDENTIFIER,
    marker,
    descriptors,
    (descriptor) => saveWaterSample(account, descriptor, version, marker)
  );
  await saveHealthPreference(account.key(hydrationSigKey(date)), signature);
  addLog(
    `[Writeback] Hydration ${date}: wrote ${descriptors.length} record(s)`,
    'INFO'
  );
};

interface BrushDescriptor {
  start: Date;
  end: Date;
}

/**
 * The day's brushes logged in Sparky (by hand or with the timer) that have a time
 * and a duration. Brushes that came from Apple Health are never written back,
 * and the read side skips Sparky's own samples, so nothing loops.
 */
const buildBrushDescriptors = async (
  date: string
): Promise<BrushDescriptor[]> => {
  const sessions = await fetchOralCareSessions(date, date);
  const descriptors: BrushDescriptor[] = [];
  for (const session of sessions) {
    if (session.care_type !== 'brushing') continue;
    if (!isSparkyOralCareProvider(session.provider)) continue;
    if (!session.start_time || !session.duration_seconds) continue;
    const start = new Date(session.start_time);
    if (Number.isNaN(start.getTime())) continue;
    descriptors.push({
      start,
      end: new Date(start.getTime() + session.duration_seconds * 1000),
    });
  }
  return descriptors;
};

const brushSignature = (descriptors: BrushDescriptor[]): string =>
  hashString(
    descriptors
      .map((d) => `${d.start.toISOString()}~${d.end.toISOString()}`)
      .sort()
      .join('|')
  );

const writeToothbrushingForDate = async (
  account: WritebackAccount,
  date: string,
  version: number
): Promise<void> => {
  if (
    await hasLegacyExports(
      HEALTH_PREFERENCE_PREFIX,
      toothbrushingUuidsKey(date)
    )
  )
    return;
  const descriptors = await buildBrushDescriptors(date);

  const signature = brushSignature(descriptors);
  if (
    signature ===
    (await loadHealthPreference<string>(account.key(toothbrushingSigKey(date))))
  ) {
    addLog(`[Writeback] Toothbrushing ${date}: unchanged — skipped`, 'DEBUG');
    return;
  }

  await saveHealthPreference(account.key(toothbrushingSigKey(date)), '');
  const marker = account.key(`toothbrushing-${date}-${version}`);
  await replaceSamples(
    account,
    toothbrushingUuidsKey(date),
    TOOTHBRUSHING_IDENTIFIER,
    marker,
    descriptors,
    (descriptor) =>
      saveCategorySample(
        TOOTHBRUSHING_IDENTIFIER,
        TOOTHBRUSHING_NOT_APPLICABLE,
        descriptor.start,
        descriptor.end,
        { SparkyWritebackVersion: version, [ATTEMPT_KEY]: marker }
      )
  );
  await saveHealthPreference(account.key(toothbrushingSigKey(date)), signature);
  addLog(
    `[Writeback] Toothbrushing ${date}: wrote ${descriptors.length} record(s)`,
    'INFO'
  );
};

// Active metrics that also hold a granted write permission. Hydration gates on
// DietaryWater; nutrition gates on DietaryEnergyConsumed (individual denied nutrients
// are handled by the per-type filter in writeNutritionForDate, not by gating here). A
// metric the user hasn't granted is skipped WITHOUT holding the cursor — exactly as
// Android does — so it doesn't retry forever.
const writableMetrics = (metrics: WritebackMetric[]): WritebackMetric[] =>
  metrics.filter((m) => {
    const gate: ObjectTypeIdentifier = isHealthKitBodyMetric(m.id)
      ? bodyIdentifierFor(m.id)
      : m.id === 'vo2Max'
        ? VO2_IDENTIFIER
        : m.id === 'toothbrushing'
          ? TOOTHBRUSHING_IDENTIFIER
          : m.id === 'exercise'
            ? WORKOUT_TYPE
            : m.id === 'hydration'
              ? DIETARY_WATER_IDENTIFIER
              : DIETARY_ENERGY_IDENTIFIER;
    const ok = isAuthorized(gate);
    if (!ok)
      addLog(
        `[Writeback] Skipping ${m.defaultLabel}: write permission not granted`,
        'WARNING'
      );
    return ok;
  });

// Keep trying independent metrics and days after a failure. Only a complete
// phase can advance the account's cursor past dates outside the overlap.
const runWritebackPhase = async (
  account: WritebackAccount,
  dates: string[],
  scope: BodyWritebackScope = 'targeted'
): Promise<WritebackOutcome> => {
  const retryMetrics = typeof scope === 'object' ? scope.metrics : undefined;
  const { active, failed: settingsFailed } = await loadActiveWritebackMetrics(
    account,
    loadHealthPreference,
    retryMetrics
  );
  if (active.length === 0) return settingsFailed ? 'failed' : 'complete';

  const writable = writableMetrics(active);
  if (writable.length === 0) return settingsFailed ? 'failed' : 'complete';

  // Traceability marker stamped into written samples' metadata (no clientRecordId on iOS).
  const version = Date.now();

  // Exercise needs the profile zone (for entries without their own) and the
  // weight unit (for the sets summary); loaded once per run.
  const exerciseContext = writable.some((m) => m.id === 'exercise')
    ? await loadExerciseWritebackContext()
    : null;

  // Body measurements (#2465) come from the check-in rows, read once for the
  // whole window. A failed read skips them for the window, so the run reports
  // itself incomplete below and the cursor holds instead of moving past dates
  // whose body values were never written.
  const bodyMetrics = writable.filter((m) => isHealthKitBodyMetric(m.id));
  const vo2Metric = writable.find((m) => m.id === 'vo2Max');
  // The estimated VO2 max comes from one server read for the whole window. A
  // failed read (or a server without the route) skips it for this window without
  // holding the cursor: the estimate is derived, so the next sync writes it from
  // fresh data.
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
  let checkIns: Map<string, CheckInMeasurementRange> | null = null;
  let failed = settingsFailed;
  if (bodyMetrics.length > 0 && dates.length > 0) {
    try {
      checkIns = await loadBodyRows(scope, dates);
    } catch (error) {
      failed = true;
      addLog(
        `[Writeback] Failed to load check-ins: ${message(error)}`,
        'ERROR'
      );
    }
  }
  let recover: (() => Promise<WritebackOutcome>) | undefined;
  if (typeof scope !== 'object' && bodyMetrics.length && account.current()) {
    recover = await prepareBodyRetries(
      account,
      HEALTH_PREFERENCE_PREFIX,
      dates,
      bodyMetrics.map((m) => m.id).filter(isHealthKitBodyMetric),
      (day, retryScope) => runWritebackPhase(account, [day], retryScope),
      loadHealthPreference,
      scope === 'sync' ? checkIns : null
    );
  }

  // One worker per date. The metrics within a date stay sequential (they write distinct
  // sample types to the same day, so there's nothing to gain from racing them), but
  // distinct dates run concurrently. Each worker swallows its own errors so one failed
  // date never aborts the others.
  const writeForDate = async (date: string): Promise<void> => {
    // Toothbrushing reads its own sessions, not the daily summary, so a failed
    // summary load never holds it back.
    if (writable.some((m) => m.id === 'toothbrushing')) {
      try {
        await writeToothbrushingForDate(account, date, version);
      } catch (error) {
        failed = true;
        addLog(
          `[Writeback] Failed Toothbrushing for ${date}: ${message(error)}`,
          'ERROR'
        );
      }
    }
    if (vo2Metric && vo2Series) {
      try {
        await writeVo2MaxForDate(
          account,
          date,
          vo2Series.get(date) ?? null,
          version
        );
      } catch (error) {
        failed = true;
        addLog(
          `[Writeback] Failed ${vo2Metric.defaultLabel} for ${date}: ${message(error)}`,
          'ERROR'
        );
      }
    }
    if (checkIns) {
      for (const metric of bodyMetrics) {
        if (!isHealthKitBodyMetric(metric.id)) continue;
        try {
          await writeBodyMetricForDate(
            account,
            metric.id,
            date,
            checkIns.get(date),
            version,
            new Date(),
            metric.preferenceKey
          );
        } catch (error) {
          failed = true;
          addLog(
            `[Writeback] Failed ${metric.defaultLabel} for ${date}: ${message(error)}`,
            'ERROR'
          );
        }
      }
    }
    const diaryMetrics = writable.filter(
      (m) =>
        m.id !== 'toothbrushing' &&
        m.id !== 'vo2Max' &&
        !isHealthKitBodyMetric(m.id)
    );
    if (diaryMetrics.length === 0) return;
    let summary: DailySummary;
    try {
      summary = await fetchDailySummary(date); // once per date, shared by both metrics
    } catch (error) {
      failed = true;
      addLog(
        `[Writeback] Failed to load summary for ${date}: ${message(error)}`,
        'ERROR'
      );
      return;
    }
    for (const metric of diaryMetrics) {
      try {
        if (metric.id === 'nutrition') {
          await writeNutritionForDate(account, date, summary, version);
        } else if (metric.id === 'exercise') {
          if (exerciseContext) {
            await writeExerciseForDate(
              account,
              date,
              summary.exerciseSessions ?? [],
              version,
              {
                ...exerciseContext,
                bmrKcalPerDay: summary.calorieBalance?.bmr ?? null,
              }
            );
          }
        } else {
          await writeHydrationForDate(account, date, summary, version);
        }
      } catch (error) {
        failed = true;
        addLog(
          `[Writeback] Failed ${metric.defaultLabel} for ${date}: ${message(error)}`,
          'ERROR'
        );
      }
    }
  };

  await runTasksInBatches(dates, WRITEBACK_DATE_CONCURRENCY, writeForDate);
  if (recover && account.current()) {
    const recovered = await recover();
    if (recovered !== 'complete') return recovered;
  }
  return failed ? 'failed' : 'complete';
};

export const writebackPhase = (dates: string[]) =>
  enqueueWriteback(
    false,
    async (account) =>
      (await runWritebackPhase(account, dates)) === 'complete' &&
      account.current()
  );

export const runWriteback = () =>
  enqueueWriteback<void>(undefined, async (account) => {
    const dates = computeWritebackDates(
      await loadLastWritebackTime(account.key(''))
    );
    if (
      account.current() &&
      (await runWritebackPhase(account, dates, 'sync')) === 'complete' &&
      account.current()
    )
      await saveLastWritebackTime(account.key(''));
  });

export const removeWrittenData = (
  range: WritebackDateRange | null,
  expected?: WritebackAccount
) =>
  enqueueWriteback<WritebackRemovalResult>(
    { ok: false },
    async (account) => {
      if (!range)
        await Promise.all(
          WRITEBACK_METRICS.map((m) =>
            saveHealthPreference(account.key(m.preferenceKey), false)
          )
        );

      const ok = await removeTracked(
        account,
        HEALTH_PREFERENCE_PREFIX,
        range,
        async (name, value) => {
          if (name === 'NutritionUuids') {
            if (!value || typeof value !== 'object' || Array.isArray(value))
              return false;
            const byType = Object.fromEntries(
              Object.entries(value).map(([type, ids]) => [
                type,
                trackedIds(ids),
              ])
            );
            return (
              Object.keys(await deleteTrackedByType(account, byType)).length ===
              0
            );
          }
          if (name === 'ExerciseKeys') {
            const deferred = await deleteTrackedExercise(account, value);
            return Object.keys(deferred).length === 0;
          }
          const ids = trackedIds(value);
          if (!ids.length) return true;
          const type =
            name === 'HydrationUuids'
              ? DIETARY_WATER_IDENTIFIER
              : name === 'ToothbrushingUuids'
                ? TOOTHBRUSHING_IDENTIFIER
                : VO2_UUIDS_KEY_PREFIX === `writeback${name}:`
                  ? VO2_IDENTIFIER
                  : HEALTHKIT_BODY_IDENTIFIERS.find(
                      (t) => bodyUuidsKeyPrefixFor(t) === `writeback${name}:`
                    );
          if (!type || !isAuthorized(type)) return false;
          account.check();
          await deleteTrackedSamples(
            account,
            type,
            ids,
            type === VO2_IDENTIFIER
              ? VO2_WRITEBACK_METADATA_KEY
              : name.startsWith('Body')
                ? BODY_WRITEBACK_METADATA_KEY
                : ATTEMPT_KEY
          );
          return true;
        }
      );
      return { ok };
    },
    expected
  );
