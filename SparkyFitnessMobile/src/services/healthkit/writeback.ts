import {
  saveCategorySample,
  saveCorrelationSample,
  saveQuantitySample,
  deleteObjects,
  authorizationStatusFor,
  type CategoryValueForIdentifier,
  type CorrelationSample,
  type QuantitySample,
  type ObjectTypeIdentifier,
  type SampleTypeIdentifierWriteable,
} from '@kingstinct/react-native-healthkit';
import {
  enqueueWriteback,
  recordIds as trackedIds,
  removeTracked,
  type WritebackAccount,
} from '../shared/writebackAccount';
import { addLog } from '../LogService';
import { fetchDailySummary } from '../api/dailySummaryApi';
import {
  fetchMeasurementsRange,
  fetchWaterIntakeLog,
} from '../api/measurementsApi';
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
  deleteByKey,
  writeExerciseForDate,
} from './exerciseWriteback';
import { loadExerciseWritebackContext } from '../shared/exerciseWritebackContext';
import { checkInRowsByDate } from '../shared/bodyWriteback';
import {
  HEALTHKIT_BODY_IDENTIFIERS,
  bodyIdentifierFor,
  deleteTrackedBodySamples,
  bodyUuidsKeyPrefixFor,
  isHealthKitBodyMetric,
  writeBodyMetricForDate,
} from './bodyWriteback';
import {
  VO2_IDENTIFIER,
  VO2_UUIDS_KEY_PREFIX,
  writeVo2MaxForDate,
} from './vo2Writeback';
import { vo2SeriesByDay } from '../shared/vo2Writeback';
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
// one type per call). A failed delete doesn't abort the rest of the day's replace; the
// UUIDs that failed are returned (grouped by type) so the caller can carry them forward
// and retry, rather than orphaning those samples in HealthKit.
const deleteTrackedByType = async (
  account: WritebackAccount,
  tracked: Record<string, string[]>
): Promise<Record<string, string[]>> => {
  const failed: Record<string, string[]> = {};
  for (const [type, uuids] of Object.entries(tracked)) {
    if (uuids.length === 0) continue;
    try {
      account.check();
      await deleteObjects(type as SampleTypeIdentifierWriteable, { uuids });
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
  version: number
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
  version: number
): Promise<QuantitySample | undefined> => {
  try {
    account.check();
    const result = await saveQuantitySample(
      descriptor.identifier,
      descriptor.unit,
      descriptor.quantity,
      descriptor.start,
      descriptor.end,
      { SparkyWritebackVersion: version }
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
  if (
    signature ===
    (await loadHealthPreference<string>(account.key(nutritionSigKey(date))))
  ) {
    addLog(`[Writeback] Nutrition ${date}: unchanged — skipped`, 'DEBUG');
    return;
  }

  const previous =
    (await loadHealthPreference<Record<string, string[]>>(
      account.key(nutritionUuidsKey(date))
    )) ?? {};
  const failedDeletes = await deleteTrackedByType(account, previous);

  const tracked: Record<string, string[]> = {};
  // A failed delete means an old sample still exists in HealthKit, so the date isn't fully
  // done — start "not succeeded" so the signature is withheld and the next run retries.
  let allSucceeded = Object.keys(failedDeletes).length === 0;
  for (const descriptor of descriptors) {
    const saved = await saveFoodCorrelation(account, descriptor, version);
    if (!saved) {
      allSucceeded = false;
      continue;
    }
    // Track each contained sample's UUID grouped by its quantity type, plus the
    // correlation's own UUID under the food-correlation key, so the next run can delete
    // both (correlation cascade-delete is undocumented).
    for (const object of saved.objects) {
      const quantityType = (object as { quantityType?: string }).quantityType;
      if (quantityType) (tracked[quantityType] ??= []).push(object.uuid);
    }
    (tracked[FOOD_CORRELATION_TYPE] ??= []).push(saved.uuid);
  }

  // Carry forward any UUIDs we couldn't delete so a later run retries them — never forget
  // an orphaned HealthKit sample. (Freshly-saved UUIDs are distinct, so no dedup needed.)
  for (const [type, uuids] of Object.entries(failedDeletes)) {
    (tracked[type] ??= []).push(...uuids);
  }

  // Always persist the UUID map so the next run can delete what we wrote plus anything we
  // failed to delete. Persist the signature only when every save AND delete succeeded, so
  // a partial failure isn't treated as "done" — the cursor's 1-day overlap reconciles it.
  await saveHealthPreference(account.key(nutritionUuidsKey(date)), tracked);
  if (allSucceeded) {
    await saveHealthPreference(account.key(nutritionSigKey(date)), signature);
  }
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
  let descriptors: WaterSampleDescriptor[];
  let deferred: boolean;
  try {
    ({ descriptors, deferred } = await buildHydrationDescriptors(
      date,
      summary
    ));
  } catch (error) {
    addLog(
      `[Writeback] Failed to load water log for ${date}: ${message(error)}`,
      'ERROR'
    );
    return;
  }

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

  const previous =
    (await loadHealthPreference<string[]>(
      account.key(hydrationUuidsKey(date))
    )) ?? [];
  const tracked: string[] = [];
  let allSucceeded = true;
  if (previous.length > 0) {
    try {
      account.check();
      await deleteObjects(DIETARY_WATER_IDENTIFIER, { uuids: previous });
    } catch (error) {
      addLog(
        `[Writeback] Failed to delete previous water for ${date}: ${message(error)}`,
        'WARNING'
      );
      // Keep the undeleted UUIDs and withhold the signature so a later run retries them
      // instead of orphaning the sample in HealthKit.
      tracked.push(...previous);
      allSucceeded = false;
    }
  }

  for (const descriptor of descriptors) {
    const saved = await saveWaterSample(account, descriptor, version);
    if (saved) tracked.push(saved.uuid);
    else allSucceeded = false;
  }

  await saveHealthPreference(account.key(hydrationUuidsKey(date)), tracked);
  if (allSucceeded) {
    await saveHealthPreference(account.key(hydrationSigKey(date)), signature);
  }
  addLog(
    `[Writeback] Hydration ${date}: ${descriptors.length} entry(ies) -> wrote ${tracked.length} record(s)`,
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
  let descriptors: BrushDescriptor[];
  try {
    descriptors = await buildBrushDescriptors(date);
  } catch (error) {
    addLog(
      `[Writeback] Failed to load brushes for ${date}: ${message(error)}`,
      'ERROR'
    );
    return;
  }

  const signature = brushSignature(descriptors);
  if (
    signature ===
    (await loadHealthPreference<string>(account.key(toothbrushingSigKey(date))))
  ) {
    addLog(`[Writeback] Toothbrushing ${date}: unchanged — skipped`, 'DEBUG');
    return;
  }

  const previous =
    (await loadHealthPreference<string[]>(
      account.key(toothbrushingUuidsKey(date))
    )) ?? [];
  const tracked: string[] = [];
  let allSucceeded = true;
  if (previous.length > 0) {
    try {
      account.check();
      await deleteObjects(TOOTHBRUSHING_IDENTIFIER, { uuids: previous });
    } catch (error) {
      addLog(
        `[Writeback] Failed to delete previous brushes for ${date}: ${message(error)}`,
        'WARNING'
      );
      tracked.push(...previous);
      allSucceeded = false;
    }
  }

  for (const descriptor of descriptors) {
    try {
      account.check();
      const saved = await saveCategorySample(
        TOOTHBRUSHING_IDENTIFIER,
        TOOTHBRUSHING_NOT_APPLICABLE,
        descriptor.start,
        descriptor.end,
        { SparkyWritebackVersion: version }
      );
      if (saved) tracked.push(saved.uuid);
      else allSucceeded = false;
    } catch (error) {
      addLog(`[Writeback] Failed to save a brush: ${message(error)}`, 'ERROR');
      allSucceeded = false;
    }
  }

  await saveHealthPreference(account.key(toothbrushingUuidsKey(date)), tracked);
  if (allSucceeded) {
    await saveHealthPreference(
      account.key(toothbrushingSigKey(date)),
      signature
    );
  }
  addLog(
    `[Writeback] Toothbrushing ${date}: ${descriptors.length} brush(es) -> tracking ${tracked.length} record(s)`,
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

/**
 * Run the writeback phase for the given calendar dates. Gated per-metric on the opt-in
 * preference AND a granted write permission. Each metric/date is isolated so one
 * failure doesn't abort the rest. HealthKit has no write quota, so this returns
 * `true` once every date has been attempted, or `false` when the check-in read for
 * body measurements or a body replacement failed (the cursor holds);
 * other per-date failures are logged and reconciled by the cursor's 1-day overlap. A metric the user hasn't granted is skipped
 * without holding the cursor.
 */
const runWritebackPhase = async (
  account: WritebackAccount,
  dates: string[]
): Promise<boolean> => {
  const enabled = await Promise.all(
    WRITEBACK_METRICS.map((m) =>
      loadHealthPreference<boolean>(account.key(m.preferenceKey))
    )
  );
  const active = WRITEBACK_METRICS.filter((_, i) => enabled[i] === true);
  if (active.length === 0) return true;

  const writable = writableMetrics(active);
  if (writable.length === 0) return true;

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
  let bodyFailed = false;
  if (bodyMetrics.length > 0 && dates.length > 0) {
    try {
      checkIns = checkInRowsByDate(
        await fetchMeasurementsRange(dates[0], dates[dates.length - 1])
      );
    } catch (error) {
      bodyFailed = true;
      addLog(
        `[Writeback] Failed to load check-ins: ${message(error)}`,
        'ERROR'
      );
    }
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
            version
          );
        } catch (error) {
          bodyFailed = true;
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
        addLog(
          `[Writeback] Failed ${metric.defaultLabel} for ${date}: ${message(error)}`,
          'ERROR'
        );
      }
    }
  };

  await runTasksInBatches(dates, WRITEBACK_DATE_CONCURRENCY, writeForDate);
  return !bodyFailed;
};

export const writebackPhase = (dates: string[]) =>
  enqueueWriteback(
    false,
    async (account) =>
      (await runWritebackPhase(account, dates)) && account.current()
  );

export const runWriteback = () =>
  enqueueWriteback<void>(undefined, async (account) => {
    const dates = computeWritebackDates(
      await loadLastWritebackTime(account.key(''))
    );
    if (
      account.current() &&
      (await runWritebackPhase(account, dates)) &&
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
          const ids = trackedIds(value);
          if (!ids.length) return true;
          if (name === 'ExerciseKeys') {
            for (const key of ids)
              if (!(await deleteByKey(account, key))) return false;
            return true;
          }
          const bodyType = HEALTHKIT_BODY_IDENTIFIERS.find(
            (t) => bodyUuidsKeyPrefixFor(t) === `writeback${name}:`
          );
          if (bodyType) {
            if (!isAuthorized(bodyType)) return false;
            await deleteTrackedBodySamples(account, bodyType, ids);
            return true;
          }
          const type =
            name === 'HydrationUuids'
              ? DIETARY_WATER_IDENTIFIER
              : name === 'ToothbrushingUuids'
                ? TOOTHBRUSHING_IDENTIFIER
                : VO2_UUIDS_KEY_PREFIX === `writeback${name}:`
                  ? VO2_IDENTIFIER
                  : undefined;
          if (!type || !isAuthorized(type)) return false;
          account.check();
          await deleteObjects(type, { uuids: ids });
          return true;
        }
      );
      return { ok };
    },
    expected
  );
