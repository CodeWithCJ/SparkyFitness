import { reapplyActivityEdits } from './activityEditService.js';
import { log } from '../config/logging.js';
import { restoreRememberedCalorieLinks } from './exerciseCalorieLinkService.js';
import { CustomCategoryExistsError, ValidationError } from '../utils/errors.js';
import { isValidNumericMeasurementValue } from '@workspace/shared';
import { withTransaction, type TransactionClient } from '../db/clientScope.js';
import measurementRepository, {
  WATER_ENTRY_CLIENT_ID_INDEX,
  type CreateCustomCategoryData,
  type UpdateCustomCategoryData,
} from '../models/measurementRepository.js';
import habitRepository from '../models/habitRepository.js';
import { isUniqueViolationOn } from '../utils/uniqueViolation.js';
import {
  loadUserTimezone,
  loadUserTimezoneWithClient,
} from '../utils/timezoneLoader.js';
import {
  dayToUtcRange,
  pickMealTypeForTime,
  userHourMinute,
  clockInZone,
  instantToDay,
  instantHourMinute,
  instantToDayWithOffset,
  instantHourMinuteWithOffset,
  isValidTimeZone,
  isDayString,
  foodVolumeToMl,
  FEATURE_CUSTOM_CATEGORIES,
  createCustomCategoriesRequestSchema,
  updateCustomCategoriesRequestSchema,
  routineScheduleIssue,
  type CustomCategoryDeleteMode,
  type DatabaseCustomCategoriesMutator,
  type DatabaseCheckInMeasurementsMutator,
  OTHER_SOURCE_IDS_FIELD,
  unpackSourceIds,
  unpackWorkoutSeries,
} from '@workspace/shared';
import {
  recomputeSleepAggregatesFromStages,
  sumAsleepSeconds,
} from '../utils/sleepStageAggregates.js';
import userRepository from '../models/userRepository.js';
import sleepRepository from '../models/sleepRepository.js';
import {
  emitWebhookEvent,
  isUserInitiatedWebhookSource,
  resolveWebhookInterface,
} from './webhookService.js';
import type {
  SleepEntryInput,
  SleepEntryUpsertOptions,
  SleepStageEventInput,
} from '../models/sleepRepository.js';
import type { SleepUserProfile } from '../models/userRepository.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import waterContainerRepository from '../models/waterContainerRepository.js';
import foodRepository from '../models/foodRepository.js';
import mealRepository from '../models/mealRepository.js';
import foodEntryService from './foodEntryService.js';
import { logSavedMeal } from './savedMealLogger.js';
import mealTypeRepository from '../models/mealType.js';
import { buildFoodEntrySnapshot } from '../utils/foodEntrySnapshot.js';
import type {
  VariantNutritionSource,
  FoodNameSource,
} from '../utils/foodEntrySnapshot.js';
import type { WaterContainerResponse } from '@workspace/shared';
import hydrationTotalsService from './hydrationTotalsService.js';
import { canAccessUserData } from '../utils/permissionUtils.js';
import { checkDietPhaseTargetsAfterWeight } from './dietPhaseService.js';
import { TYPE_ALIASES } from './healthDataHandlers.js';

/**
 * The parts of a linked container's food and variant this path actually reads.
 *
 * models/food.ts still returns untyped rows; rather than carry that `any`
 * forward, these name the fields used here and stay assignable to
 * buildFoodEntrySnapshot's inputs.
 */
interface LinkedContainerFood extends FoodNameSource {
  id: string;
  default_variant?: { id: string } | null;
}

interface LinkedContainerVariant extends VariantNutritionSource {
  id: string;
}
import {
  resolveHandler,
  customMeasurementHandler,
  createCategoryResolver,
  HEALTH_TYPE_HANDLERS,
  invalidWorkoutReason,
} from './healthDataHandlers.js';
import { HEALTH_TYPE_DISPLAY_NAMES } from '../utils/healthCategoryDisplayNames.js';
import { assertSleepStageCount } from '../utils/sleepStageLimits.js';
import { isUserOriginatedSource } from '../models/syncedDataRepository.js';
import type {
  HandleBatchFn,
  PreparedHealthEntry,
} from './healthDataHandlers.js';
// Name of the per-day Active Calories summary entry written by the
// `active_calories` handler (#3620).
const ACTIVE_CALORIES_EXERCISE_NAME = 'Active Calories';
/**
 * Resolve the entry date, timestamp, and hour for a health data record using
 * the per-record timezone fallback chain:
 *   1. record_timezone (IANA)
 *   2. record_utc_offset_minutes (fixed offset)
 *   3. fallbackTimezone (account timezone)
 *
 * Basis instant varies by record type:
 *   - SleepSession: wake_time (entry date = wake day)
 *   - ExerciseSession/Workout: timestamp or date (entry date = start day)
 *   - everything else: date / entry_date / timestamp
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function resolveHealthEntryDate(entry: any, fallbackTimezone: any) {
  // 1. Determine the basis instant
  let basisField;
  if (entry.type === 'SleepSession') {
    basisField =
      entry.wake_time || entry.date || entry.entry_date || entry.timestamp;
  } else if (entry.type === 'ExerciseSession' || entry.type === 'Workout') {
    // Prefer timestamp (actual instant) over pre-bucketed date strings
    // so timezone metadata can derive the correct day from the real instant
    basisField = entry.timestamp || entry.date || entry.entry_date;
  } else {
    basisField = entry.date || entry.entry_date || entry.timestamp;
  }
  // 2. If the basis is a date-only string (YYYY-MM-DD), the record was
  // already bucketed client-side to the correct local day. Trust the date
  // as-is — applying timezone conversion to a UTC-midnight-parsed day string
  // would shift negative-offset zones to the previous day. A companion
  // `entry.timestamp` (used below for entryTimestamp/entryHour) doesn't
  // change that; basisField already prefers `date`/`entry_date` over
  // `timestamp` as the day source (see step 1), so its presence alone
  // shouldn't override an already-correct bucketed day.
  const basisIsDayOnly =
    typeof basisField === 'string' && isDayString(basisField);
  const basisDate = new Date(basisField);
  if (isNaN(basisDate.getTime())) {
    return null;
  }
  if (basisIsDayOnly) {
    // A companion `entry.timestamp` still carries the real logged instant
    // (used for `logged_at`/hourly bucketing) even though the day itself
    // comes from the trusted `date` string above.
    const tsObj = entry.timestamp ? new Date(entry.timestamp) : null;
    const hasValidTimestamp = tsObj !== null && !isNaN(tsObj.getTime());
    // Apply the same record-timezone, offset, then account-fallback
    // precedence used below (step 4) for entryHour, so an hourly bucket
    // isn't computed in the wrong zone just because the day was pre-bucketed.
    let entryHour = 0;
    if (hasValidTimestamp) {
      if (entry.record_timezone && isValidTimeZone(entry.record_timezone)) {
        entryHour = instantHourMinute(tsObj, entry.record_timezone).hour;
      } else if (
        entry.record_utc_offset_minutes !== null &&
        typeof entry.record_utc_offset_minutes === 'number'
      ) {
        entryHour = instantHourMinuteWithOffset(
          tsObj,
          entry.record_utc_offset_minutes
        ).hour;
      } else {
        entryHour = instantHourMinute(tsObj, fallbackTimezone).hour;
      }
    }
    return {
      parsedDate: basisField,
      entryTimestamp: hasValidTimestamp
        ? tsObj.toISOString()
        : basisDate.toISOString(),
      entryHour,
    };
  }
  // 3. Determine the timestamp for entryTimestamp (prefer explicit timestamp)
  let entryTimestamp;
  if (entry.timestamp) {
    const tsObj = new Date(entry.timestamp);
    entryTimestamp = isNaN(tsObj.getTime())
      ? basisDate.toISOString()
      : tsObj.toISOString();
  } else {
    entryTimestamp = basisDate.toISOString();
  }
  // The instant used for hour derivation
  const hourBasis = entry.timestamp ? new Date(entry.timestamp) : null;
  const validHourBasis =
    hourBasis && !isNaN(hourBasis.getTime()) ? hourBasis : null;
  // 4. Resolve timezone (fallback chain)
  if (entry.record_timezone && isValidTimeZone(entry.record_timezone)) {
    return {
      parsedDate: instantToDay(basisDate, entry.record_timezone),
      entryTimestamp,
      entryHour: validHourBasis
        ? instantHourMinute(validHourBasis, entry.record_timezone).hour
        : 0,
    };
  }
  if (
    entry.record_utc_offset_minutes !== null &&
    typeof entry.record_utc_offset_minutes === 'number'
  ) {
    return {
      parsedDate: instantToDayWithOffset(
        basisDate,
        entry.record_utc_offset_minutes
      ),
      entryTimestamp,
      entryHour: validHourBasis
        ? instantHourMinuteWithOffset(
            validHourBasis,
            entry.record_utc_offset_minutes
          ).hour
        : 0,
    };
  }
  // Fallback to account timezone — log for observability (Phase 4 tracking)
  log(
    'DEBUG',
    `[resolveHealthEntryDate] No per-record timezone metadata for type=${entry.type}, falling back to account timezone (${fallbackTimezone})`
  );
  return {
    parsedDate: instantToDay(basisDate, fallbackTimezone),
    entryTimestamp,
    entryHour: validHourBasis
      ? instantHourMinute(validHourBasis, fallbackTimezone).hour
      : 0,
  };
}
// Delete-then-insert idempotency for provider-sourced entries: groups the given
// entries by source, computes each source's [min,max] resolved-day range, and
// invokes deleteFn(userId, startDate, endDate, source) so a re-sync of a date
// range never duplicates rows.
//
// Only provider sources are range-deleted (#2938). An entry with no source, or
// with a user-originated one ('manual', 'sparky', 'workout preset', ...), is
// skipped: those rows are what the person logged, and a source-less payload
// used to default to 'manual' and wipe their logged workout sessions. Entries
// the handler will reject (see `isRejected`) are skipped too, so a malformed
// record cannot delete anything before it fails.
//
// `keepDailySummaryName` keeps the per-day summary row of that name (no
// source_id, zero duration, no preset) out of the delete. Workouts pass Active
// Calories (#3620): that summary is written by `active_calories`, not a
// workout, and is often not re-sent in the same request, so deleting it here
// lost that day's summary for good. Workouts that carry the same name are
// still deleted.
async function preCleanEntriesBySourceAndDate(
  entries: Record<string, unknown>[],
  fallbackTimezone: string,
  userId: string,
  label: string,
  deleteFn: (
    userId: string,
    startDate: string,
    endDate: string,
    source: string,
    excludedExerciseName?: string,
    keepSourceIds?: string[],
    keepDailySummaryName?: string
  ) => Promise<unknown>,
  isRejected: (entry: Record<string, unknown>) => boolean = () => false,
  keepDailySummaryName?: string
) {
  if (entries.length === 0) return;
  // Maps, not plain objects: a source such as 'constructor' or '__proto__'
  // would otherwise resolve to an inherited property and throw.
  const daysBySource = new Map<string, Set<string>>();
  // Records this payload will re-insert anyway. They are held back from the
  // delete so the write path updates them in place instead, which preserves the
  // telemetry a summary-only re-send does not carry — the route, laps and
  // heart-rate zones hang off exercise_entry_id with ON DELETE CASCADE, so
  // deleting the parent first destroys them and the re-insert cannot restore
  // what the client never sent (#2300).
  const keepIdsBySource = new Map<string, Set<string>>();
  for (const entry of entries) {
    // Kept as sent: the handler stores this exact value, so the delete must
    // match it. Only the emptiness check ignores surrounding whitespace.
    const source = typeof entry.source === 'string' ? entry.source : '';
    if (!source.trim() || isUserOriginatedSource(source)) continue;
    // Held back even when the record is rejected or its date is unreadable:
    // it will not be re-inserted, so a valid sibling's span must not sweep
    // away the copy already stored.
    if (typeof entry.source_id === 'string' && entry.source_id.length > 0) {
      const keep = keepIdsBySource.get(source) ?? new Set<string>();
      keep.add(entry.source_id);
      keepIdsBySource.set(source, keep);
    }
    // The same for workouts sent in the other requests of a split upload.
    const otherIds = unpackSourceIds(entry[OTHER_SOURCE_IDS_FIELD]);
    if (otherIds.length > 0) {
      const keep = keepIdsBySource.get(source) ?? new Set<string>();
      for (const id of otherIds) keep.add(id);
      keepIdsBySource.set(source, keep);
    }
    // A rejected record never widens the span it would have replaced.
    if (isRejected(entry)) continue;
    const resolved = resolveHealthEntryDate(entry, fallbackTimezone);
    if (!resolved) continue;
    const days = daysBySource.get(source) ?? new Set<string>();
    days.add(resolved.parsedDate);
    daysBySource.set(source, days);
  }
  for (const [source, daySet] of daysBySource) {
    const days = [...daySet].sort();
    if (days.length === 0) continue;
    const startDate = days[0];
    const endDate = days[days.length - 1];
    const keepSourceIds = [...(keepIdsBySource.get(source) ?? [])];
    log(
      'info',
      `[processHealthData] Pre-cleanup: Deleting existing ${label} for source '${source}' from ${startDate} to ${endDate}` +
        (keepSourceIds.length > 0
          ? `, keeping ${keepSourceIds.length} re-sent record(s) for in-place update.`
          : '.')
    );
    await deleteFn(
      userId,
      startDate,
      endDate,
      source,
      undefined,
      keepSourceIds,
      keepDailySummaryName
    );
  }
}

async function processHealthData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  healthDataArray: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  options?: { legacyWorkoutSetMinutes?: boolean }
) {
  // Before the pre-cleanup, which must see an unreadable workout as rejected.
  healthDataArray = (healthDataArray as Record<string, unknown>[]).map((d) =>
    d.type === 'ExerciseSession' || d.type === 'Workout'
      ? unpackWorkoutSeries(d)
      : d
  );
  const tz = await loadUserTimezone(userId);
  const processedResults = [];
  const errors = [];
  const skipped = [];
  const tzMetadataByType = {};
  const tzFallbackByType = {};
  // Loaded at most once per batch and shared across every sleep session so we don't
  // re-query the user profile per record. Lazy so non-sleep syncs pay nothing.
  let sleepContext:
    | { tz: string; userProfile: SleepUserProfile | null | undefined }
    | undefined;
  const getSleepContext = async () => {
    if (!sleepContext) {
      sleepContext = {
        tz,
        userProfile: await userRepository.getUserProfile(userId),
      };
    }
    return sleepContext;
  };
  // 0. Pre-Cleanup (delete-then-insert idempotency) for exercise/workout sessions.
  // Sleep is intentionally excluded: a partial-window re-sync (e.g. only
  // post-midnight stages) must NOT wipe the previously-stored full night — sleep
  // ingest is merge-based via upsertSleepStageEvent ON CONFLICT + aggregate
  // recompute (issue #1180). Nutrition is also excluded: it upserts each entry by
  // (source, source_id) in its handler, so it needs no range-delete and can be
  // chunked freely by the client. The day's Active Calories summary row is
  // kept too: it is not a workout and is often not re-sent with the workouts
  // (#3620).
  await preCleanEntriesBySourceAndDate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    healthDataArray.filter(
      (d: any) =>
        (d.type === 'ExerciseSession' || d.type === 'Workout') &&
        d.source !== 'google_fit_takeout'
    ),
    tz,
    userId,
    'exercise entries',
    exerciseEntryDb.deleteExerciseEntriesByEntrySourceAndDate,
    (entry) => invalidWorkoutReason(entry) !== null,
    ACTIVE_CALORIES_EXERCISE_NAME
  );
  // Only the pre-cleanup reads it; it is not part of the workout.
  healthDataArray = (healthDataArray as Record<string, unknown>[]).map((d) => {
    if (d[OTHER_SOURCE_IDS_FIELD] === undefined) return d;
    const { [OTHER_SOURCE_IDS_FIELD]: _otherIds, ...rest } = d;
    return rest;
  });
  // Request-scoped dependencies for the handlers: categories are fetched at
  // most once per request (see createCategoryResolver).
  const batchContext = {
    userId,
    actingUserId,
    getSleepContext,
    processSleepEntry,
    resolveCategory: createCategoryResolver(),
    legacyWorkoutSetMinutes: options?.legacyWorkoutSetMinutes ?? false,
  };
  const pendingBatches = new Map<HandleBatchFn, PreparedHealthEntry[]>();
  for (const dataEntry of healthDataArray) {
    const { value, type, date, timestamp } = dataEntry;
    const isDeletion =
      dataEntry.deleted === true || dataEntry.action === 'delete';
    if (isDeletion) {
      if (!type) {
        errors.push({
          error: 'Missing required field: type in deletion entry',
          entry: dataEntry,
        });
        continue;
      }
      if (!dataEntry.source_id) {
        errors.push({
          error: 'Missing required field: source_id for health data deletion',
          entry: dataEntry,
        });
        continue;
      }
      const handler = resolveHandler(type);
      if (handler !== HEALTH_TYPE_HANDLERS.water) {
        skipped.push({
          reason: `Deletion is currently only supported for water entries (received ${type})`,
          entry: dataEntry,
        });
        continue;
      }
      const resolved =
        date || timestamp ? resolveHealthEntryDate(dataEntry, tz) : null;
      const group = pendingBatches.get(handler.handleBatch!);
      const prepared: PreparedHealthEntry = {
        entry: dataEntry,
        parsedDate: resolved?.parsedDate ?? '',
        entryTimestamp: resolved?.entryTimestamp ?? '',
        entryHour: resolved?.entryHour ?? 0,
      };
      if (group) {
        group.push(prepared);
      } else {
        pendingBatches.set(handler.handleBatch!, [prepared]);
      }
      continue;
    }

    // Check for required fields. Note: 'value' is not required for complex types like SleepSession, Stress, Workout.
    const complexTypes = [
      'SleepSession',
      'Stress',
      'ExerciseSession',
      'Workout',
      'Nutrition',
      // Skin temperature from Health Connect can carry deviation-only deltas
      // when the tracker does not supply an absolute baseline temperature.
      'skin_temperature',
      'SkinTemperature',
      // Imported medications and doses carry their own fields, never a
      // scalar `value` (see healthDataHandlers' synced medication handlers).
      'Medication',
      'MedicationDose',
    ];
    const isComplexType = complexTypes.includes(type);
    if (
      (!isComplexType && (value === undefined || value === null)) ||
      !type ||
      (!date && !timestamp)
    ) {
      // Check for undefined/null value only for non-complex types
      errors.push({
        error:
          'Missing required fields: value (for scalar types), type, or date/timestamp in one of the entries',
        entry: dataEntry,
      });
      continue;
    }
    const resolved = resolveHealthEntryDate(dataEntry, tz);
    if (!resolved) {
      const dateToParse = date || dataEntry.entry_date || timestamp;
      log(
        'error',
        `Date/Timestamp parsing error: Invalid date '${dateToParse}'`
      );
      errors.push({
        error: `Invalid date/timestamp format for entry: ${JSON.stringify(dataEntry)}.`,
        entry: dataEntry,
      });
      continue;
    }
    // Track timezone metadata presence per type for observability
    const entryType = dataEntry.type || 'unknown';
    if (
      dataEntry.record_timezone ||
      (dataEntry.record_utc_offset_minutes !== null &&
        dataEntry.record_utc_offset_minutes !== undefined)
    ) {
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      tzMetadataByType[entryType] = (tzMetadataByType[entryType] || 0) + 1;
    } else {
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      tzFallbackByType[entryType] = (tzFallbackByType[entryType] || 0) + 1;
    }
    const parsedDate = resolved.parsedDate;
    const entryTimestamp = resolved.entryTimestamp;
    const entryHour = resolved.entryHour;
    // Dispatch to the type's handler (see healthDataHandlers.ts); types
    // without a dedicated handler are stored as custom measurements.
    const handler = resolveHandler(type) ?? customMeasurementHandler;
    // Batch-capable types are queued and flushed after the loop; handlers
    // sharing one handleBatch function share a write group.
    if (handler.handleBatch) {
      const group = pendingBatches.get(handler.handleBatch);
      const prepared = {
        entry: dataEntry,
        parsedDate,
        entryTimestamp,
        entryHour,
      };
      if (group) {
        group.push(prepared);
      } else {
        pendingBatches.set(handler.handleBatch, [prepared]);
      }
      continue;
    }
    try {
      const outcome = await handler.handle(dataEntry, {
        ...batchContext,
        parsedDate,
        entryTimestamp,
        entryHour,
      });
      if (outcome.status === 'success') {
        processedResults.push({ type, status: 'success', data: outcome.data });
      } else if (outcome.status === 'error') {
        errors.push({ error: outcome.error, entry: dataEntry });
      } else {
        skipped.push({ reason: outcome.reason, entry: dataEntry });
      }
    } catch (error) {
      log(
        'error',
        `Error processing health data entry ${JSON.stringify(dataEntry)}:`,
        error
      );
      errors.push({
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error: `Failed to process entry: ${error.message}`,
        entry: dataEntry,
      });
    }
  }
  // Flush the queued batch groups: each group writes through one repository
  // transaction; outcomes come back aligned with the group's entries.
  for (const [handleBatch, group] of pendingBatches) {
    let outcomes;
    try {
      outcomes = await handleBatch(group, batchContext);
    } catch (error) {
      log('error', 'Error processing health data batch:', error);
      for (const prepared of group) {
        errors.push({
          // @ts-expect-error TS(2571): Object is of type 'unknown'.
          error: `Failed to process entry: ${error.message}`,
          entry: prepared.entry,
        });
      }
      continue;
    }
    for (let i = 0; i < group.length; i++) {
      const { entry } = group[i];
      const outcome = outcomes[i];
      if (!outcome) {
        errors.push({
          error: 'Failed to process entry: missing batch outcome',
          entry,
        });
      } else if (outcome.status === 'success') {
        processedResults.push({
          type: entry.type,
          status: 'success',
          data: outcome.data,
        });
      } else if (outcome.status === 'error') {
        errors.push({ error: outcome.error, entry });
      } else {
        skipped.push({ reason: outcome.reason, entry });
      }
    }
  }
  // Log timezone metadata coverage per type for observability
  const fallbackTypes = Object.keys(tzFallbackByType);
  if (fallbackTypes.length > 0) {
    const details = fallbackTypes
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      .map((t) => `${t}=${tzFallbackByType[t]}`)
      .join(', ');
    log(
      'INFO',
      `[processHealthData] Timezone fallback to account tz (${tz}) by type: ${details}`
    );
  }
  const metadataTypes = Object.keys(tzMetadataByType);
  if (metadataTypes.length > 0) {
    const details = metadataTypes
      // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
      .map((t) => `${t}=${tzMetadataByType[t]}`)
      .join(', ');
    log(
      'DEBUG',
      `[processHealthData] Timezone metadata present by type: ${details}`
    );
  }
  // A synced weight can end a diet phase whose target the trend reached.
  if (
    Array.isArray(healthDataArray) &&
    healthDataArray.some((entry: { type?: unknown } | null) => {
      const type = typeof entry?.type === 'string' ? entry.type : '';
      return (TYPE_ALIASES[type] ?? type) === 'weight';
    })
  ) {
    await checkDietPhaseTargetsAfterWeight(userId, actingUserId);
  }
  // The workouts were replaced above; link again those that came back.
  if (
    healthDataArray.some(
      (d: { type?: string }) =>
        d.type === 'ExerciseSession' || d.type === 'Workout'
    )
  ) {
    await restoreRememberedCalorieLinks(userId);
  }
  // Per-record error contract: the request succeeded even if individual
  // records did not, so per-record failures are reported in the body rather
  // than thrown. `errors` and `skipped` are always present (possibly empty).
  // A sync writes whole recordings back, over any trim made on them.
  if (
    healthDataArray.some(
      (d: { type?: string }) =>
        d.type === 'ExerciseSession' || d.type === 'Workout'
    )
  ) {
    await reapplyActivityEdits(userId, actingUserId);
  }
  return {
    message:
      errors.length > 0
        ? 'Some health data entries could not be processed.'
        : 'All health data successfully processed.',
    processed: processedResults,
    errors,
    skipped,
  };
}
// Helper function to get or create a custom category
async function getOrCreateCustomCategory(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  categoryName: any,
  dataType = 'numeric',
  measurementType = 'N/A'
) {
  const displayName = HEALTH_TYPE_DISPLAY_NAMES[categoryName as string];
  // Try to get existing category
  const existingCategories =
    await measurementRepository.getCustomCategories(userId);
  const category = existingCategories.find(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (cat: any) => cat.name === categoryName
  );
  if (category) {
    // Backfill a friendly display_name for health-derived categories created
    // before labels existed (e.g. the HRV category first added by Fitbit/Google).
    if (displayName && !category.display_name) {
      await measurementRepository.updateCustomCategory(
        category.id,
        userId,
        actingUserId,
        { display_name: displayName }
      );
      return { ...category, display_name: displayName };
    }
    return category;
  } else {
    // Create new category if it doesn't exist
    const newCategoryData = {
      user_id: userId,
      created_by_user_id: actingUserId, // Use actingUserId for audit
      name: categoryName,
      display_name: displayName ?? null,
      measurement_type: measurementType, // Default to numeric for Health Connect data
      frequency: 'Daily', // Default frequency, can be refined later if needed
      data_type: dataType, // Default to numeric for new categories from health data
    };
    const newCategory =
      await measurementRepository.createCustomCategory(newCategoryData);
    // The stored settings win: a concurrent create may have made the category first.
    return { ...newCategoryData, ...newCategory.category };
  }
}
async function getWaterIntake(
  authenticatedUserId: string,
  targetUserId: string,
  date: string
) {
  try {
    return await hydrationTotalsService.resolveWaterTotalsForDate(
      targetUserId,
      authenticatedUserId,
      date
    );
  } catch (error) {
    log(
      'error',
      `Error fetching water intake for user ${targetUserId} on ${date} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
interface WaterTotalRow {
  entry_date: string;
  total_ml: string | number;
}

interface WaterIntakeDayTotal {
  entry_date: string;
  water_ml: number;
}

async function getWaterIntakeByDateRange(
  authenticatedUserId: string,
  targetUserId: string,
  startDate: string,
  endDate: string
): Promise<WaterIntakeDayTotal[]> {
  try {
    const waterTotals = await measurementRepository.getWaterTotalsByDateRange(
      targetUserId,
      startDate,
      endDate
    );
    // total_ml is a SUM, so pg hands it back as a string; normalize here so no caller parses.
    return (waterTotals as WaterTotalRow[]).map((row) => ({
      entry_date: row.entry_date,
      water_ml: Number(row.total_ml) || 0,
    }));
  } catch (error) {
    log(
      'error',
      `Error fetching water intake range for user ${targetUserId} from ${startDate} to ${endDate} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
/** Removes the meal a meal-linked drink logged (#2898); never fails the "-". */
async function deleteLoggedDrinkMeal(
  userId: string,
  actingUserId: string,
  foodEntryMealId: string
): Promise<boolean> {
  if (
    actingUserId !== userId &&
    !(await canAccessUserData(userId, 'diary', actingUserId))
  ) {
    log(
      'warn',
      `Delegate ${actingUserId} lacks diary write permission to delete linked drink meal ${foodEntryMealId} for ${userId}.`
    );
    return false;
  }
  try {
    await foodEntryService.deleteFoodEntryMeal(userId, foodEntryMealId);
    return true;
  } catch (error: unknown) {
    log(
      'warn',
      `Could not delete linked food entry meal ${foodEntryMealId}:`,
      error
    );
    return false;
  }
}

async function upsertWaterIntake(
  authenticatedUserId: string,
  actingUserId: string,
  entryDate: string,
  changeDrinks: number,
  containerId: number | null,
  // Mobile offline-queue idempotency key; names exactly one "+" press.
  clientId: string | null = null
) {
  try {
    if (clientId) {
      if (changeDrinks !== 1) {
        throw new Error('A client_id is only valid for a single drink.');
      }
      // Already logged by an earlier attempt of this same request (for
      // example one that timed out on the phone but committed here): answer
      // with the current totals and log nothing.
      const alreadyLogged =
        await measurementRepository.findWaterIntakeLogByClientId(
          authenticatedUserId,
          clientId
        );
      if (alreadyLogged) {
        // The first attempt may have stopped between writing the drink and
        // updating the day's total: bring the total in line before answering.
        await measurementRepository.recomputeWaterAggregateForUser(
          authenticatedUserId,
          actingUserId,
          entryDate,
          'manual'
        );
        return await hydrationTotalsService.resolveWaterTotalsForDate(
          authenticatedUserId,
          actingUserId,
          entryDate
        );
      }
    }
    let amountPerDrink: number;
    let containerName: string | null = null;
    let containerRow: WaterContainerResponse | null = null;

    if (containerId) {
      containerRow = await waterContainerRepository.getWaterContainerById(
        containerId,
        authenticatedUserId
      );
      if (containerRow) {
        const servings = Math.max(
          1,
          Number(containerRow.servings_per_container) || 1
        );
        amountPerDrink = Number(containerRow.volume) / servings;
        containerName = containerRow.name || null;
      } else {
        log(
          'warn',
          `Container with ID ${containerId} not found for user ${authenticatedUserId}. Using default amount per drink.`
        );
        amountPerDrink = 2000 / 8; // Default: 2000ml / 8 servings
        containerId = null;
      }
    } else {
      amountPerDrink = 2000 / 8; // Default: 2000ml / 8 servings
    }

    const removedFoodEntryIds: string[] = [];
    const removedFoodEntryMealIds: string[] = [];

    if (changeDrinks > 0) {
      // 5a. Additions: check if container is linked to a food (#2115)
      let linkedFood: LinkedContainerFood | null = null;
      let linkedVariant: LinkedContainerVariant | null = null;
      let targetMealTypeId: string | null = null;

      // How much of the linked food one press logs. Defaults to 1 so a
      // container saved before this column existed behaves exactly as before.
      const linkedQuantity =
        Number(containerRow?.linked_quantity) > 0
          ? Number(containerRow?.linked_quantity)
          : 1;
      // A volume on a LINKED container is an explicit override meaning "the
      // glass holds more liquid than the food itself" (concentrate, tablet,
      // powder). Unlinked containers always carry a volume, so this flag is
      // only consulted inside the linked branch below.
      const hasVolumeOverride =
        Number(containerRow?.volume) > 0 && !!containerRow?.linked_food_id;

      let userTz: string | null = null;
      // #2898: the saved meal a press logs, when the drink links to one.
      let linkedMeal: { id: string; serving_unit: string | null } | null = null;
      if (
        containerRow &&
        (containerRow.linked_food_id || containerRow.linked_meal_id)
      ) {
        const tz = await loadUserTimezone(authenticatedUserId);
        userTz = tz;
        if (containerRow.linked_food_id) {
          linkedFood = await foodRepository.getFoodById(
            containerRow.linked_food_id,
            authenticatedUserId
          );
          if (linkedFood) {
            const variantId =
              containerRow.linked_variant_id || linkedFood.default_variant?.id;
            if (variantId) {
              linkedVariant = await foodRepository.getFoodVariantById(
                variantId,
                authenticatedUserId
              );
            }
          }
        } else if (containerRow.linked_meal_id) {
          linkedMeal =
            (await mealRepository.getMealById(
              containerRow.linked_meal_id,
              authenticatedUserId
            )) ?? null;
          if (!linkedMeal) {
            log(
              'warn',
              `Linked meal of container ${containerRow.id} is not available to user ${authenticatedUserId}. Logging water only.`
            );
          } else if (changeDrinks > 1) {
            throw Object.assign(
              new Error('Meal-linked drinks can only be logged one at a time.'),
              { status: 400 }
            );
          }
        }
        const verifiedMealType = containerRow.linked_meal_type_id
          ? await mealTypeRepository.getMealTypeById(
              containerRow.linked_meal_type_id,
              authenticatedUserId
            )
          : null;
        if (verifiedMealType) {
          // An explicit link means "always this bucket" -- e.g. a custom
          // "Drinks" meal type the user wants every drink to land in.
          targetMealTypeId = containerRow.linked_meal_type_id;
        } else {
          // #2115: otherwise attribute the drink to when it actually happened.
          // The same coffee is breakfast at 08:00 and dinner at 20:00, so a
          // fixed bucket misreports a drink taken several times a day. The
          // previous fallback took getAllMealTypes()[0], which put every drink
          // all day into the first meal type.
          //
          // pickMealTypeForTime wraps the rule the diary, the photo estimate
          // and mobile all use, so a drink pressed from a container lands in
          // the same meal as the same food logged by hand a minute earlier.
          const mealTypes: Array<{
            id: string;
            name: string;
            default_time?: string | null;
          }> =
            (await mealTypeRepository.getAllMealTypes(authenticatedUserId)) ??
            [];
          // The meal times are wall-clock times in the user's own day, so
          // "now" has to be read in their zone. Taking the server's clock put
          // a 15:16 drink for a UTC-4 user at 19:16, a whole meal away.
          targetMealTypeId =
            pickMealTypeForTime(mealTypes, userHourMinute(tz))?.id ?? null;
        }
      }

      for (let i = 0; i < changeDrinks; i++) {
        let createdFoodEntryId: string | null = null;
        let createdFoodEntryMealId: string | null = null;
        let drinkWaterMl = amountPerDrink;
        const hydrationFactor =
          containerRow?.hydration_factor !== undefined &&
          containerRow?.hydration_factor !== null
            ? Number(containerRow.hydration_factor)
            : 1.0;

        if (linkedFood && linkedVariant) {
          const snapshot = buildFoodEntrySnapshot(linkedFood, linkedVariant);
          const entryTime = userTz ? clockInZone(userTz) : null;
          const foodEntryInput = {
            user_id: authenticatedUserId,
            food_id: linkedFood.id,
            variant_id: linkedVariant.id,
            meal_type_id: targetMealTypeId,
            // #2115: one press logs linked_quantity servings of the variant, so
            // its calories, caffeine and alcohol all scale with the container.
            // This was hardcoded to 1, leaving no way to say "my mug is two
            // servings" and making servings_per_container meaningless here.
            quantity: linkedQuantity,
            unit: linkedVariant.serving_unit || 'serving',
            entry_date: entryDate,
            entry_time: entryTime,
            food_entry_meal_id: null,
            meal_plan_template_id: null,
            // Same key as the water row below, so a duplicate stops at the
            // food entry instead of creating a second one.
            client_id: clientId,
            ...snapshot,
          };

          const createdEntry = await foodRepository.createFoodEntry(
            foodEntryInput,
            actingUserId
          );
          if (createdEntry?.id) {
            createdFoodEntryId = createdEntry.id;
          }

          // Precedence, highest first:
          //   1. the container's own volume, when the user set it as an
          //      override. The food is then not the whole drink -- a cordial
          //      concentrate, an electrolyte tablet or a powder in a 500 ml
          //      glass -- and only the glass knows the hydration. This used to
          //      sit LAST, so a volume typed on a linked container was silently
          //      discarded whenever the food had any water of its own.
          //   2. the food's own water, scaled the way every nutrient is: the
          //      column holds the amount per serving_size, so consuming
          //      linked_quantity of it is value * quantity / serving_size --
          //      the same formula the diary and reports use. Omitting the
          //      divisor turned a 250 ml drink holding 22 ml of water into
          //      5500 ml, and looked plausible only at quantity 1.
          //   3. the logged amount read as a volume, for foods served in ml/l.
          //      No divisor there: the quantity is already an absolute amount
          //      in a volume unit.
          if (hasVolumeOverride) {
            drinkWaterMl = amountPerDrink * hydrationFactor;
          } else {
            const foodExplicitWater = Number(linkedVariant.water_ml);
            if (Number.isFinite(foodExplicitWater) && foodExplicitWater > 0) {
              const servingSize = Number(linkedVariant.serving_size) || 0;
              const consumedWater =
                servingSize > 0
                  ? (foodExplicitWater * linkedQuantity) / servingSize
                  : foodExplicitWater;
              drinkWaterMl = consumedWater * hydrationFactor;
            } else {
              const volFallback = foodVolumeToMl(
                linkedQuantity,
                linkedVariant.serving_unit || ''
              );
              drinkWaterMl =
                volFallback !== null
                  ? volFallback * hydrationFactor
                  : amountPerDrink * hydrationFactor;
            }
          }
        }

        if (linkedMeal) {
          // The glass volume is the drink's water; the meal's own ingredients
          // are left out of the food water sum.
          drinkWaterMl = amountPerDrink * hydrationFactor;
          const logged = await logSavedMeal(authenticatedUserId, actingUserId, {
            userId: authenticatedUserId,
            mealId: linkedMeal.id,
            mealTypeId: targetMealTypeId,
            entryDate,
            entryTime: userTz ? clockInZone(userTz) : null,
            quantity: linkedQuantity,
            unit: linkedMeal.serving_unit || 'serving',
            clientId,
          });
          createdFoodEntryMealId = logged?.id ?? null;
        }

        try {
          await measurementRepository.insertWaterIntakeLog(
            authenticatedUserId,
            actingUserId,
            entryDate,
            drinkWaterMl,
            containerId || null,
            containerName,
            'manual',
            null,
            createdFoodEntryId,
            hydrationFactor,
            undefined,
            clientId,
            createdFoodEntryMealId
          );
        } catch (insertError) {
          // A copy of this same request committed first. Its drink counts;
          // this one is the duplicate.
          if (
            clientId &&
            isUniqueViolationOn(insertError, WATER_ENTRY_CLIENT_ID_INDEX)
          ) {
            break;
          }
          if (createdFoodEntryMealId) {
            await deleteLoggedDrinkMeal(
              authenticatedUserId,
              actingUserId,
              createdFoodEntryMealId
            ).catch(() => {});
          }
          throw insertError;
        }
      }

      await measurementRepository.recomputeWaterAggregateForUser(
        authenticatedUserId,
        actingUserId,
        entryDate,
        'manual'
      );
    } else if (changeDrinks < 0) {
      // 5b. Decrements: delete the most recent log entries and their linked food entries
      const logEntries = await measurementRepository.getWaterIntakeLogByDate(
        authenticatedUserId,
        entryDate,
        'manual'
      );
      const requestedDrinks = Math.abs(changeDrinks);
      const entriesToRemove = Math.min(requestedDrinks, logEntries.length);

      for (let i = 0; i < entriesToRemove; i++) {
        const entry = logEntries[i];
        if (entry) {
          const deleted = await measurementRepository.deleteWaterIntakeLog(
            entry.id,
            authenticatedUserId
          );
          if (deleted?.food_entry_id) {
            removedFoodEntryIds.push(deleted.food_entry_id);
            await foodRepository
              .deleteFoodEntry(deleted.food_entry_id, authenticatedUserId)
              .catch((err: unknown) => {
                log(
                  'warn',
                  `Could not delete linked food entry ${deleted.food_entry_id}:`,
                  err
                );
              });
          }
          if (deleted?.food_entry_meal_id) {
            const mealDeleted = await deleteLoggedDrinkMeal(
              authenticatedUserId,
              actingUserId,
              deleted.food_entry_meal_id
            );
            if (mealDeleted) {
              removedFoodEntryMealIds.push(deleted.food_entry_meal_id);
            }
          }
        }
      }
      await measurementRepository.recomputeWaterAggregateForUser(
        authenticatedUserId,
        actingUserId,
        entryDate,
        'manual'
      );
    }

    // Return the latest totals after the upsert, through the same owner the GET
    // uses. Reading the ledger aggregate directly here made this endpoint
    // report a water_ml that excluded food-derived water while GET
    // /water-intake included it -- the same field, two values, for any user who
    // had opted in to add_food_water_to_intake.
    const finalRecord = await hydrationTotalsService.resolveWaterTotalsForDate(
      authenticatedUserId,
      actingUserId,
      entryDate
    );

    if (removedFoodEntryIds.length > 0 || removedFoodEntryMealIds.length > 0) {
      return {
        ...finalRecord,
        ...(removedFoodEntryIds.length > 0 ? { removedFoodEntryIds } : {}),
        ...(removedFoodEntryMealIds.length > 0
          ? { removedFoodEntryMealIds }
          : {}),
      };
    }
    return finalRecord;
  } catch (error) {
    log(
      'error',
      `Error upserting water intake for user ${authenticatedUserId} by ${actingUserId}:`,
      error
    );
    throw error;
  }
}
// Logs a raw ml amount into the itemized water_intake_entries log AND keeps the
// aggregated water_intake row (the daily total read by the dashboard) in sync.
// Used by callers that log a plain amount rather than a container-based drink
// count (e.g. the AI chat log_water tool), mirroring how upsertWaterIntake keeps
// both tables reconciled for the manual "+" button.
async function logWaterIntakeAmount(
  authenticatedUserId: string,
  actingUserId: string,
  entryDate: string,
  waterMl: number,
  source = 'manual',
  // Mobile offline-queue idempotency key for a custom-amount entry (#3734),
  // same contract as upsertWaterIntake's clientId.
  clientId: string | null = null
) {
  try {
    if (clientId) {
      const alreadyLogged =
        await measurementRepository.findWaterIntakeLogByClientId(
          authenticatedUserId,
          clientId
        );
      if (alreadyLogged) {
        return await hydrationTotalsService.resolveWaterTotalsForDate(
          authenticatedUserId,
          actingUserId,
          entryDate
        );
      }
    }

    // Keep the ledger and its daily aggregate atomic. A losing insert must
    // finish rollback and release before the independent totals lookup.
    let replay = false;
    try {
      await withTransaction(
        { targetUserId: authenticatedUserId, actorUserId: actingUserId },
        async (client) => {
          await measurementRepository.insertWaterIntakeLog(
            authenticatedUserId,
            actingUserId,
            entryDate,
            waterMl,
            null,
            null,
            source,
            null,
            null,
            null,
            client,
            clientId
          );
          await measurementRepository.recomputeWaterAggregate(
            client,
            authenticatedUserId,
            actingUserId,
            entryDate,
            source
          );
        }
      );
    } catch (error) {
      if (
        !clientId ||
        !isUniqueViolationOn(error, WATER_ENTRY_CLIENT_ID_INDEX)
      ) {
        throw error;
      }
      replay = true;
    }

    // Return the latest totals through the same owner the GET uses, matching
    // upsertWaterIntake's response shape.
    const totals = await hydrationTotalsService.resolveWaterTotalsForDate(
      authenticatedUserId,
      actingUserId,
      entryDate
    );
    if (!replay && isUserInitiatedWebhookSource(source)) {
      emitWebhookEvent(
        authenticatedUserId,
        'water.logged',
        {
          entry_date: entryDate,
          water_ml: totals?.water_ml ?? null,
        },
        resolveWebhookInterface(source)
      );
    }
    return totals;
  } catch (error) {
    log(
      'error',
      `Error logging water intake amount for user ${authenticatedUserId} by ${actingUserId}:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getWaterIntakeEntryById(authenticatedUserId: any, id: any) {
  try {
    const entryOwnerId = await measurementRepository.getWaterIntakeEntryOwnerId(
      id,
      authenticatedUserId
    );
    if (!entryOwnerId) {
      throw new Error('Water intake entry not found.');
    }
    const entry = await measurementRepository.getWaterIntakeEntryById(
      id,
      authenticatedUserId
    );
    return entry;
  } catch (error) {
    log(
      'error',
      `Error fetching water intake entry ${id} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function updateWaterIntake(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  id: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateData: any
) {
  try {
    const entryOwnerId = await measurementRepository.getWaterIntakeEntryOwnerId(
      id,
      authenticatedUserId
    );
    if (!entryOwnerId) {
      throw new Error('Water intake entry not found.');
    }
    if (entryOwnerId !== authenticatedUserId) {
      throw new Error(
        'Forbidden: You do not have permission to update this water intake entry.'
      );
    }
    const updatedEntry = await measurementRepository.updateWaterIntake(
      id,
      authenticatedUserId,
      actingUserId,
      updateData
    );
    if (!updatedEntry) {
      throw new Error(
        'Water intake entry not found or not authorized to update.'
      );
    }
    return updatedEntry;
  } catch (error) {
    log(
      'error',
      `Error updating water intake entry ${id} by ${authenticatedUserId} on behalf of ${actingUserId}:`,
      error
    );
    throw error;
  }
}
async function deleteWaterIntake(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  id: any
) {
  try {
    const entryOwnerId = await measurementRepository.getWaterIntakeEntryOwnerId(
      id,
      authenticatedUserId
    );
    if (!entryOwnerId) {
      throw new Error('Water intake entry not found.');
    }
    if (entryOwnerId !== authenticatedUserId) {
      throw new Error(
        'Forbidden: You do not have permission to delete this water intake entry.'
      );
    }
    const success = await measurementRepository.deleteWaterIntake(
      id,
      authenticatedUserId
    );
    if (!success) {
      throw new Error('Water intake entry not found.');
    }
    return { message: 'Water intake entry deleted successfully.' };
  } catch (error) {
    log(
      'error',
      `Error deleting water intake entry ${id} by ${authenticatedUserId} on behalf of ${actingUserId}:`,
      error
    );
    throw error;
  }
}
async function upsertCheckInMeasurements(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  measurements: any
) {
  try {
    const result = await measurementRepository.upsertCheckInMeasurements(
      authenticatedUserId,
      actingUserId,
      entryDate,
      measurements,
      'manual'
    );
    if (measurements?.weight !== undefined && measurements?.weight !== null) {
      await checkDietPhaseTargetsAfterWeight(authenticatedUserId, actingUserId);
    }
    if (result && isUserInitiatedWebhookSource(measurements?.source)) {
      emitWebhookEvent(
        authenticatedUserId,
        'checkin.logged',
        {
          entry_date: entryDate,
          weight: result?.weight ?? measurements?.weight ?? null,
        },
        resolveWebhookInterface(measurements?.source)
      );
    }
    return result;
  } catch (error) {
    log(
      'error',
      `Error upserting check-in measurements for user ${authenticatedUserId} by ${actingUserId}:`,
      error
    );
    throw error;
  }
}
async function getCheckInMeasurements(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  targetUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  date: any
) {
  try {
    const row =
      await measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate(
        targetUserId,
        date
      );
    return row || {};
  } catch (error) {
    log(
      'error',
      `Error fetching check-in measurements for user ${targetUserId} on ${date} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function getLatestCheckInMeasurementsOnOrBeforeDate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  targetUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  date: any
) {
  try {
    const measurement =
      await measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate(
        targetUserId,
        date
      );
    return measurement || null;
  } catch (error) {
    log(
      'error',
      `Error fetching latest check-in measurements on or before ${date} for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function updateCheckInMeasurements(
  userId: string,
  actingUserId: string,
  entryDate: string,
  updateData: DatabaseCheckInMeasurementsMutator,
  id: string
) {
  const updated = await measurementRepository.updateCheckInMeasurements(
    userId,
    actingUserId,
    entryDate,
    updateData,
    'manual',
    id
  );
  if (!updated) {
    throw new Error(
      'Check-in measurement not found or not authorized to update.'
    );
  }
  if (updateData?.weight !== undefined && updateData?.weight !== null) {
    await checkDietPhaseTargetsAfterWeight(userId, actingUserId);
  }
  return updated;
}

async function deleteCheckInMeasurements(
  userId: string,
  id: string,
  actingUserId: string
) {
  const deleted = await measurementRepository.deleteCheckInMeasurements(
    id,
    userId,
    actingUserId
  );
  if (!deleted) throw new Error('Check-in measurement not found.');
  return { message: 'Check-in measurement deleted successfully.' };
}

const OWNER_ONLY_CUSTOM_CATEGORY_NAMES = new Set<string>(
  FEATURE_CUSTOM_CATEGORIES.cycle ?? []
);

function isDelegatedActor(
  actorUserId: string | undefined | null,
  targetUserId: string | undefined | null
): boolean {
  return Boolean(actorUserId && targetUserId && actorUserId !== targetUserId);
}

async function getCategoryClassificationSets(userId: string): Promise<{
  knownIds: Set<string>;
  ownerOnlyIds: Set<string>;
}> {
  const categories = await measurementRepository.getCustomCategories(userId);
  const knownIds = new Set<string>();
  const ownerOnlyIds = new Set<string>();
  for (const cat of categories as Array<{ id: string; name?: string }>) {
    knownIds.add(cat.id);
    if (cat.name && OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(cat.name)) {
      ownerOnlyIds.add(cat.id);
    }
  }
  return { knownIds, ownerOnlyIds };
}

async function filterEntriesForActor(
  actorUserId: string,
  targetUserId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entries: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any[]> {
  if (!isDelegatedActor(actorUserId, targetUserId) || entries.length === 0) {
    return entries;
  }
  const needsCategoryLookup = entries.some(
    (entry) => !entry.custom_categories?.name && entry.category_id
  );
  const classification = needsCategoryLookup
    ? await getCategoryClassificationSets(targetUserId)
    : null;
  return entries.filter((entry) => {
    const categoryName = entry.custom_categories?.name;
    if (categoryName) {
      return !OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(categoryName);
    }
    if (entry.category_id && classification) {
      // Fail closed if category_id cannot be resolved to a non-reproductive category.
      return (
        classification.knownIds.has(entry.category_id) &&
        !classification.ownerOnlyIds.has(entry.category_id)
      );
    }
    return true;
  });
}

async function getCustomCategories(
  authenticatedUserId: string,
  targetUserId: string
) {
  try {
    let finalUserId = authenticatedUserId;
    if (targetUserId && targetUserId !== authenticatedUserId) {
      finalUserId = targetUserId;
    }
    const categories =
      await measurementRepository.getCustomCategories(finalUserId);
    if (isDelegatedActor(authenticatedUserId, finalUserId)) {
      return categories.filter(
        (cat: { name?: string }) =>
          !cat.name || !OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(cat.name)
      );
    }
    return categories;
  } catch (error) {
    log(
      'error',
      `Error fetching custom categories for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function createCustomCategory(
  authenticatedUserId: string,
  actingUserId: string,
  categoryData: DatabaseCustomCategoriesMutator
) {
  try {
    const parsed = createCustomCategoriesRequestSchema.safeParse(categoryData);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((issue) => issue.message).join(', ')
      );
    }
    const data = parsed.data;
    if (!data.name) {
      throw new ValidationError('name is required');
    }
    if (data.is_routine) {
      if (data.data_type !== 'boolean') {
        throw new ValidationError('Only yes/no categories can be routines');
      }
      if (OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(data.name)) {
        throw new ValidationError(
          'A reproductive custom category cannot be a routine.'
        );
      }
    }
    if (
      isDelegatedActor(actingUserId, authenticatedUserId) &&
      data.name &&
      OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(data.name)
    ) {
      throw new Error(
        'Forbidden: You do not have permission to create this custom category.'
      );
    }
    const toCreate: CreateCustomCategoryData = {
      ...data,
      name: data.name,
      user_id: authenticatedUserId, // Ensure user_id is set from authenticated user
      created_by_user_id: actingUserId, // Use actingUserId for audit
    };
    const { id, created, category } =
      await measurementRepository.createCustomCategory(toCreate);
    if (!created && category?.is_archived) {
      if (
        (data.data_type ?? 'numeric') !== (category.data_type ?? 'numeric') ||
        data.measurement_type !== category.measurement_type
      ) {
        throw new CustomCategoryExistsError(toCreate.name, true);
      }
      const isRoutine = data.is_routine ?? false;
      try {
        await updateCustomCategory(
          authenticatedUserId,
          category.id,
          {
            ...data,
            display_name: data.display_name ?? null,
            is_archived: false,
            is_routine: isRoutine,
            routine_group: isRoutine ? (data.routine_group ?? null) : null,
            notes: isRoutine ? (data.notes ?? null) : null,
            schedule_type: isRoutine ? (data.schedule_type ?? null) : null,
            schedule_days_of_week: isRoutine
              ? (data.schedule_days_of_week ?? null)
              : null,
            schedule_interval_days: isRoutine
              ? (data.schedule_interval_days ?? null)
              : null,
            schedule_start_date: isRoutine
              ? (data.schedule_start_date ?? null)
              : null,
            reminder_times: isRoutine ? (data.reminder_times ?? null) : null,
          },
          actingUserId,
          { requireArchived: true }
        );
        return { id: category.id };
      } catch (restoreError) {
        const msg = restoreError instanceof Error ? restoreError.message : '';
        if (
          msg === 'Custom category not found.' ||
          msg === 'Custom category not found or not authorized to update.'
        ) {
          const retry =
            await measurementRepository.createCustomCategory(toCreate);
          if (retry.created) {
            return { id: retry.id };
          }
          throw new CustomCategoryExistsError(toCreate.name);
        }
        throw restoreError;
      }
    }
    if (!created) {
      throw new CustomCategoryExistsError(toCreate.name);
    }
    return { id };
  } catch (error) {
    if (error instanceof CustomCategoryExistsError) throw error;
    log(
      'error',
      `Error creating custom category for user ${authenticatedUserId} by ${actingUserId}:`,
      error
    );
    throw error;
  }
}
async function updateCustomCategory(
  authenticatedUserId: string,
  id: string,
  updateData: UpdateCustomCategoryData,
  actingUserId?: string,
  options?: { requireArchived?: boolean }
) {
  const actorUserId = actingUserId || authenticatedUserId;
  try {
    const categoryOwnerId =
      await measurementRepository.getCustomCategoryOwnerId(
        id,
        authenticatedUserId
      );
    if (!categoryOwnerId) {
      throw new Error('Custom category not found.');
    }
    if (categoryOwnerId !== authenticatedUserId) {
      throw new Error(
        'Forbidden: You do not have permission to update this custom category.'
      );
    }
    const parsed = updateCustomCategoriesRequestSchema.safeParse(updateData);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((issue) => issue.message).join(', ')
      );
    }
    const data = parsed.data;
    const categories =
      await measurementRepository.getCustomCategories(authenticatedUserId);
    const existing = (categories ?? []).find(
      (cat: {
        id: string;
        name?: string;
        data_type?: string | null;
        is_routine?: boolean | null;
        schedule_type?: string | null;
        schedule_days_of_week?: number[] | null;
        schedule_interval_days?: number | null;
      }) => cat.id === id
    );
    // Validate the state the row will have after this update. An existing
    // routine can keep is_routine omitted while data_type moves off boolean,
    // which the database constraint would reject as a 500.
    const finalIsRoutine = data.is_routine ?? existing?.is_routine ?? false;
    const finalDataType = data.data_type ?? existing?.data_type;
    // A rename can land on a reserved name, so check the name it will have.
    const finalName = data.name ?? existing?.name;
    if (finalIsRoutine) {
      if (finalDataType !== 'boolean') {
        throw new ValidationError('Only yes/no categories can be routines');
      }
      if (finalName && OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(finalName)) {
        throw new ValidationError(
          'A reproductive custom category cannot be a routine.'
        );
      }
      // Omitted schedule fields keep their saved values and null clears
      // them, so check the schedule the row will have.
      const scheduleIssue = routineScheduleIssue({
        schedule_type:
          data.schedule_type !== undefined
            ? data.schedule_type
            : existing?.schedule_type,
        schedule_days_of_week:
          data.schedule_days_of_week !== undefined
            ? data.schedule_days_of_week
            : existing?.schedule_days_of_week,
        schedule_interval_days:
          data.schedule_interval_days !== undefined
            ? data.schedule_interval_days
            : existing?.schedule_interval_days,
      });
      if (scheduleIssue === 'weekdays_required') {
        throw new ValidationError(
          'weekdays are required for a specific-days schedule'
        );
      }
      if (scheduleIssue === 'interval_required') {
        throw new ValidationError(
          'interval days are required for an every-n-days schedule'
        );
      }
    }
    if (data.name !== undefined) {
      if (
        isDelegatedActor(actorUserId, authenticatedUserId) &&
        OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(data.name)
      ) {
        throw new Error(
          'Forbidden: You do not have permission to rename a category to a reserved reproductive name.'
        );
      }
      if (
        existing?.name &&
        OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(existing.name) &&
        data.name !== existing.name
      ) {
        throw new Error(
          'Forbidden: Built-in reproductive custom categories cannot be renamed; update display_name instead.'
        );
      }
    }
    const updatedCategory = await measurementRepository.updateCustomCategory(
      id,
      authenticatedUserId,
      actorUserId,
      data,
      ...(options?.requireArchived ? [{ requireArchived: true }] : [])
    );
    if (!updatedCategory) {
      if (options?.requireArchived) {
        const stillExists =
          await measurementRepository.getCustomCategoryOwnerId(
            id,
            authenticatedUserId
          );
        if (stillExists) {
          throw new CustomCategoryExistsError(
            finalName ?? updateData.name ?? ''
          );
        }
      }
      throw new Error('Custom category not found or not authorized to update.');
    }
    return updatedCategory;
  } catch (error) {
    if (error instanceof CustomCategoryExistsError) throw error;
    log(
      'error',
      `Error updating custom category ${id} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

async function getRoutinesForDay(
  authenticatedUserId: string,
  targetUserId: string,
  date: string
) {
  if (!isDayString(date)) {
    throw new ValidationError('date must be a valid YYYY-MM-DD day.');
  }
  const ownerId = targetUserId || authenticatedUserId;
  const routines = await habitRepository.getRoutinesForDay(ownerId, date);
  return { date, routines };
}

async function logRoutine(
  authenticatedUserId: string,
  routineId: string,
  date: string,
  done: boolean
) {
  if (!isDayString(date)) {
    throw new ValidationError('date must be a valid YYYY-MM-DD day.');
  }
  const habits = (await habitRepository.listHabits(
    authenticatedUserId
  )) as Array<{
    id: string;
    is_routine?: boolean | null;
  }>;
  const routine = habits.find((habit) => habit.id === routineId);
  if (!routine || !routine.is_routine) {
    throw new Error('Routine not found.');
  }
  await habitRepository.upsertHabitLog(
    authenticatedUserId,
    routineId,
    date,
    done ? 'true' : 'false',
    { requireRoutine: true }
  );
  const routineState = await habitRepository.getRoutineForDay(
    authenticatedUserId,
    routineId,
    date
  );
  return { id: routineId, date, done, routine: routineState };
}
async function deleteCustomCategory(
  authenticatedUserId: string,
  id: string,
  actingUserId?: string,
  mode: CustomCategoryDeleteMode = 'hide'
) {
  const actorUserId = actingUserId || authenticatedUserId;
  try {
    const categoryOwnerId =
      await measurementRepository.getCustomCategoryOwnerId(
        id,
        authenticatedUserId
      ); // Pass authenticatedUserId
    if (!categoryOwnerId) {
      throw new Error('Custom category not found.');
    }
    if (categoryOwnerId !== authenticatedUserId) {
      throw new Error(
        'Forbidden: You do not have permission to delete this custom category.'
      );
    }
    if (isDelegatedActor(actorUserId, authenticatedUserId)) {
      const categories =
        await measurementRepository.getCustomCategories(authenticatedUserId);
      const existing = categories.find(
        (cat: { id: string; name?: string }) => cat.id === id
      );
      if (
        !existing?.name ||
        OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(existing.name)
      ) {
        throw new Error(
          'Forbidden: You do not have permission to delete this custom category.'
        );
      }
    }
    if (mode !== 'delete_with_history') {
      const hidden = await measurementRepository.archiveCustomCategory(
        id,
        authenticatedUserId,
        actorUserId
      );
      if (!hidden) throw new Error('Custom category not found.');
      return {
        message:
          'Custom category hidden. Your logged measurements are preserved.',
        status: 'hidden',
      };
    }
    const success = await measurementRepository.deleteCustomCategory(
      id,
      authenticatedUserId,
      actorUserId
    );
    if (!success) {
      throw new Error('Custom category not found.');
    }
    return {
      message: 'Custom category and its logged measurements deleted.',
      status: 'deleted_with_history',
    };
  } catch (error) {
    log(
      'error',
      `Error deleting custom category ${id} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function getCustomMeasurementEntries(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  limit: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  orderBy: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  filterObj: any,
  actorUserId?: string
) {
  // Renamed 'filter' to 'filterObj' for clarity
  try {
    // The targetUserId is implicitly the authenticatedUserId for this endpoint
    const entries = await measurementRepository.getCustomMeasurementEntries(
      authenticatedUserId,
      limit,
      orderBy,
      filterObj
    ); // Pass filterObj
    return await filterEntriesForActor(
      actorUserId ?? authenticatedUserId,
      authenticatedUserId,
      entries
    );
  } catch (error) {
    log(
      'error',
      `Error fetching custom measurement entries for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
/** Projects the requested day in the account timezone, independent of imported bucket dates. */
async function getCustomMeasurementTimelineEntries(
  authenticatedUserId: string,
  targetUserId: string,
  date: string
) {
  const timezone = await loadUserTimezone(targetUserId);
  const { start, end } = dayToUtcRange(date, timezone);
  const entries =
    await measurementRepository.getCustomMeasurementTimelineEntries(
      targetUserId,
      authenticatedUserId,
      start,
      end
    );
  return filterEntriesForActor(authenticatedUserId, targetUserId, entries);
}

async function getCustomMeasurementEntriesByDate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  targetUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  date: any
) {
  try {
    const entries =
      await measurementRepository.getCustomMeasurementEntriesByDate(
        targetUserId,
        date
      );
    return await filterEntriesForActor(
      authenticatedUserId,
      targetUserId,
      entries
    );
  } catch (error) {
    log(
      'error',
      `Error fetching custom measurement entries for user ${targetUserId} on ${date} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function getCustomMeasurementEntriesByDateRange(
  authenticatedUserId: string,
  targetUserId: string,
  startDate: string,
  endDate: string
) {
  try {
    const entries =
      await measurementRepository.getCustomMeasurementEntriesByDateRange(
        targetUserId,
        startDate,
        endDate
      );
    return await filterEntriesForActor(
      authenticatedUserId,
      targetUserId,
      entries
    );
  } catch (error) {
    log(
      'error',
      `Error fetching custom measurement entries for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

/**
 * Latest manual value per custom category on or before `date`, one row per
 * category. Backs the mobile Daily editor's previous-value hints; only manual
 * sources are returned so a health-sync sample never becomes a suggestion the
 * user can adopt into a manual entry.
 */
async function getLatestManualCustomEntriesOnOrBeforeDate(
  authenticatedUserId: string,
  targetUserId: string,
  date: string
) {
  try {
    const entries =
      await measurementRepository.getLatestManualCustomEntriesOnOrBeforeDate(
        targetUserId,
        date
      );
    return await filterEntriesForActor(
      authenticatedUserId,
      targetUserId,
      entries
    );
  } catch (error) {
    log(
      'error',
      `Error fetching latest manual custom entries on or before ${date} for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function getCheckInMeasurementsByDateRange(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any
) {
  try {
    const measurements =
      await measurementRepository.getCheckInMeasurementsByDateRange(
        userId,
        startDate,
        endDate
      );
    return measurements;
  } catch (error) {
    log(
      'error',
      `Error fetching check-in measurements for user ${userId} from ${startDate} to ${endDate} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function getCustomMeasurementsByDateRange(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  categoryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any
) {
  try {
    if (isDelegatedActor(authenticatedUserId, userId)) {
      const { knownIds, ownerOnlyIds } =
        await getCategoryClassificationSets(userId);
      if (!knownIds.has(categoryId) || ownerOnlyIds.has(categoryId)) {
        return [];
      }
    }
    const measurements =
      await measurementRepository.getCustomMeasurementsByDateRange(
        userId,
        categoryId,
        startDate,
        endDate
      );
    return measurements;
  } catch (error) {
    log(
      'error',
      `Error fetching custom measurements for user ${userId}, category ${categoryId} from ${startDate} to ${endDate} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
/**
 * Recomputes an entry's bedtime, wake, durations and score from its stored
 * stages (the primary cluster) and saves them.
 */
async function storeSleepAggregatesFromStages(
  userId: string,
  entryId: string,
  actingUserId: string,
  stages: SleepStageEventInput[],
  db: TransactionClient
) {
  const aggregates = recomputeSleepAggregatesFromStages(stages);
  await sleepRepository.updateSleepEntryAggregates(
    userId,
    entryId,
    actingUserId,
    aggregates,
    db
  );
  return aggregates;
}

async function processSleepEntry(
  userId: string,
  actingUserId: string,
  sleepEntryData: SleepEntryInput,
  // Batch callers pass an already-loaded profile + timezone to skip a per-session
  // DB round-trip; single-entry callers omit it and load directly below.
  // Kept for the handlers that pass their sleep context; the score no longer
  // needs the profile (age), so nothing here reads it.
  _prefetched?: {
    tz: string;
    userProfile: SleepUserProfile | null | undefined;
  },
  options: SleepEntryUpsertOptions = {}
): Promise<{ id: string } & Record<string, unknown>> {
  assertSleepStageCount(sleepEntryData.stage_events?.length ?? 0);
  log(
    'debug',
    `[processSleepEntry] Received sleepEntryData: ${JSON.stringify(sleepEntryData)}`
  );
  try {
    const originalHadStages =
      Array.isArray(sleepEntryData.stage_events) &&
      sleepEntryData.stage_events.length > 0;
    let stage_events = sleepEntryData.stage_events;
    const {
      stage_events: _stage_events,
      entry_date,
      bedtime,
      wake_time,
      duration_in_seconds,
      time_asleep_in_seconds: _time_asleep_in_seconds,
      source,
      sleep_score: incomingSleepScore,
      deep_sleep_seconds,
      light_sleep_seconds,
      rem_sleep_seconds,
      awake_sleep_seconds,
      ...rest
    } = sleepEntryData;
    // If no stage events are provided, create one "asleep, stage unspecified"
    // stage for the night (#4126): the source said the person slept but not
    // how, so it counts as time asleep without claiming light sleep. We do NOT
    // run overlap-delete in this path — the synthetic default would wipe legitimate
    // pre-existing stages stored from earlier real syncs.
    if (!stage_events || stage_events.length === 0) {
      log(
        'info',
        `No sleep stage events provided for entry on ${entry_date}. Creating default 'asleep' sleep stage.`
      );
      stage_events = [
        {
          stage_type: 'asleep',
          start_time: bedtime,
          end_time: wake_time,
          duration_in_seconds: duration_in_seconds,
        },
      ];
    }
    // Transient time-asleep to seed the first upsert + score; the recompute below
    // overwrites it from the durable merged stages. Excludes awake/in_bed/unknown.
    const timeAsleepInSeconds = sumAsleepSeconds(stage_events);
    // A score a device reported is kept as its own (Garmin, Oura, Polar, ...);
    // 0 is how several sources say "no score". Sparky's own score is stored
    // separately by the sleep repository once the night is saved.
    const deviceScore = Number(incomingSleepScore);
    const sleepScore =
      Number.isFinite(deviceScore) && deviceScore > 0 && deviceScore <= 100
        ? deviceScore
        : null;
    const entryToUpsert = {
      entry_date: entry_date,
      bedtime: new Date(bedtime),
      wake_time: new Date(wake_time),
      duration_in_seconds: Math.round(Number(duration_in_seconds)) || 0,
      time_asleep_in_seconds: Math.round(Number(timeAsleepInSeconds)) || 0,
      sleep_score: sleepScore,
      source: source,
      deep_sleep_seconds: Math.round(Number(deep_sleep_seconds)) || 0,
      light_sleep_seconds: Math.round(Number(light_sleep_seconds)) || 0,
      rem_sleep_seconds: Math.round(Number(rem_sleep_seconds)) || 0,
      awake_sleep_seconds: Math.round(Number(awake_sleep_seconds)) || 0,
      ...rest, // Include any other properties
    };
    log(
      'debug',
      '[processSleepEntry] entryToUpsert before upsert:',
      entryToUpsert
    );
    // A fixed Recovery reading must only see a complete import. Hold the
    // night lock through stage reconciliation, sibling repair and totals.
    const rescoreIds: string[] = [];
    const result = await withTransaction(
      { targetUserId: userId },
      async (db) => {
        const { created, ...newSleepEntry } =
          await sleepRepository.upsertSleepEntry(
            userId,
            actingUserId,
            entryToUpsert,
            // Rescore once after the merged totals commit.
            { ...options, rescore: false, deferStageAggregates: true },
            db
          );
        // A summary-only retry must never overwrite previously synced detail.
        let mergedStages = originalHadStages
          ? []
          : await sleepRepository.getSleepStageEventsByEntryId(
              userId,
              newSleepEntry.id,
              db
            );
        if (!mergedStages.length) {
          await sleepRepository.mergeSleepStageEvents(
            userId,
            newSleepEntry.id,
            stage_events.map((stage) => ({
              ...stage,
              duration_in_seconds:
                Math.round(Number(stage.duration_in_seconds)) || 0,
            })),
            actingUserId,
            db
          );
          mergedStages = await sleepRepository.getSleepStageEventsByEntryId(
            userId,
            newSleepEntry.id,
            db
          );
        }
        const aggregates = await storeSleepAggregatesFromStages(
          userId,
          newSleepEntry.id,
          actingUserId,
          mergedStages,
          db
        );
        rescoreIds.push(newSleepEntry.id);
        // A new session whose stages an earlier sync merged into another entry
        // of this night (a nap stored inside the night before #3240): take them
        // out of that entry so they are not stored twice.
        if (created && originalHadStages) {
          const siblingIds =
            await sleepRepository.removeSessionStagesFromSiblingEntries(
              userId,
              newSleepEntry.id,
              entry_date,
              source,
              bedtime,
              wake_time,
              db
            );
          for (const siblingId of siblingIds) {
            const siblingStages =
              await sleepRepository.getSleepStageEventsByEntryId(
                userId,
                siblingId,
                db
              );
            if (siblingStages.length > 0) {
              await storeSleepAggregatesFromStages(
                userId,
                siblingId,
                actingUserId,
                siblingStages,
                db
              );
              rescoreIds.push(siblingId);
            } else {
              // Every stage it held was this session's, so it was a copy of the
              // entry above. Recomputing would leave it with no bedtime, and an
              // entry without times matches any later write of that night. Delete
              // it only if it is still empty under a row lock, so a concurrent
              // sync that added stages after the read above is not cascaded away.
              await sleepRepository.deleteSleepEntryIfEmpty(
                userId,
                siblingId,
                db
              );
            }
          }
        }
        return {
          ...newSleepEntry,
          ...aggregates,
        };
      }
    );
    for (const id of rescoreIds)
      await sleepRepository.rescoreSleepEntry(userId, id);
    return result;
  } catch (error) {
    log('error', `Error in processSleepEntry for user ${userId}:`, error);
    throw error;
  }
}

async function updateSleepEntry(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateData: any
) {
  try {
    const {
      stage_events,
      bedtime,
      wake_time,
      duration_in_seconds,
      entry_date,
      ...entryDetails
    } = updateData;
    assertSleepStageCount(stage_events?.length ?? 0);
    // Web edit path: derive time asleep the same way as sync (excludes awake/in_bed/
    // unknown) so editing a synced entry never re-inflates it with the in-bed envelope.
    const timeAsleepInSeconds = sumAsleepSeconds(stage_events);
    const updatedEntryDetails = {
      ...entryDetails,
      entry_date: entry_date, // Trust the passed entry_date
      bedtime: bedtime ? new Date(bedtime) : undefined,
      wake_time: wake_time ? new Date(wake_time) : undefined,
      duration_in_seconds: duration_in_seconds,
      time_asleep_in_seconds: timeAsleepInSeconds, // Populate time_asleep_in_seconds
      stage_events,
    };
    // Replace stages and update the parent in one transaction. Scoring follows
    // the committed update, and readers never see a partially edited entry.
    return await sleepRepository.updateSleepEntry(
      userId,
      entryId,
      actingUserId,
      updatedEntryDetails
    );
  } catch (error) {
    log(
      'error',
      `Error in updateSleepEntry for user ${userId}, entry ${entryId}:`,
      error
    );
    throw error;
  }
}
interface UpsertCustomMeasurementPayload {
  category_id: string;
  value: string | number | boolean;
  entry_date: string;
  entry_hour?: number | null;
  entry_timestamp?: string | null;
  notes?: string | null;
  source?: string;
  timezone?: string | null;
  expected_unit?: string;
}

async function upsertCustomMeasurementEntry(
  authenticatedUserId: string,
  actingUserId: string,
  payload: UpsertCustomMeasurementPayload
) {
  try {
    const {
      category_id,
      value,
      entry_date,
      entry_hour,
      entry_timestamp,
      notes,
      source = 'manual',
    } = payload;
    // Fetch category details to get the frequency
    const categories =
      await measurementRepository.getCustomCategories(authenticatedUserId);
    const category = categories.find(
      (cat: {
        id: string;
        frequency: string;
        name?: string;
        measurement_type?: string;
        data_type?: string;
      }) => cat.id === category_id
    );
    if (!category) {
      throw new Error(`Custom category with ID ${category_id} not found.`);
    }
    if (
      isDelegatedActor(actingUserId, authenticatedUserId) &&
      category.name &&
      OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(category.name)
    ) {
      throw new Error(
        'Forbidden: You do not have permission to modify this custom category.'
      );
    }
    if (
      category.data_type === 'numeric' &&
      String(value ?? '').trim() !== '' &&
      !isValidNumericMeasurementValue(value)
    ) {
      throw new ValidationError(
        'Value must be a valid number for a numeric category.'
      );
    }
    const userTimezone =
      payload.timezone && isValidTimeZone(payload.timezone)
        ? payload.timezone
        : await loadUserTimezone(authenticatedUserId);
    const expectedCategoryUnit =
      payload.expected_unit ?? category.measurement_type;
    const result = await measurementRepository.upsertCustomMeasurement(
      authenticatedUserId,
      actingUserId,
      category_id,
      value,
      entry_date,
      entry_hour,
      entry_timestamp,
      notes,
      category.frequency, // Pass the frequency to the repository
      source, // Pass the source to the repository
      userTimezone,
      undefined,
      expectedCategoryUnit
    );
    return result;
  } catch (error) {
    log(
      'error',
      `Error upserting custom measurement entry for user ${authenticatedUserId} by ${actingUserId}:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteCustomMeasurementEntry(
  authenticatedUserId: any,
  id: any,
  actingUserId?: string
) {
  const actorUserId = actingUserId || authenticatedUserId;
  try {
    const entryOwnerId =
      await measurementRepository.getCustomMeasurementOwnerId(
        id,
        authenticatedUserId
      );
    if (!entryOwnerId) {
      throw new Error('Custom measurement entry not found.');
    }
    if (entryOwnerId !== authenticatedUserId) {
      throw new Error(
        'Forbidden: You do not have permission to delete this custom measurement entry.'
      );
    }
    if (isDelegatedActor(actorUserId, authenticatedUserId)) {
      const categoryName =
        await measurementRepository.getCustomMeasurementCategoryName(
          id,
          authenticatedUserId
        );
      if (!categoryName || OWNER_ONLY_CUSTOM_CATEGORY_NAMES.has(categoryName)) {
        throw new Error(
          'Forbidden: You do not have permission to delete this custom measurement entry.'
        );
      }
    }
    const success = await measurementRepository.deleteCustomMeasurement(
      id,
      authenticatedUserId
    );
    if (!success) {
      throw new Error('Custom measurement entry not found.');
    }
    return { message: 'Custom measurement entry deleted successfully.' };
  } catch (error) {
    log(
      'error',
      `Error deleting custom measurement entry ${id} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getMostRecentMeasurement(
  userId: any,
  measurementType: any,
  onDate?: string
) {
  try {
    const measurement = await measurementRepository.getMostRecentMeasurement(
      userId,
      measurementType,
      onDate
    );
    return measurement;
  } catch (error) {
    log(
      'error',
      `Error fetching most recent ${measurementType} for user ${userId}:`,
      error
    );
    throw error;
  }
}
export const getSleepEntriesByUserIdAndDateRange =
  sleepRepository.getSleepEntriesByUserIdAndDateRange;
export const deleteSleepEntry = sleepRepository.deleteSleepEntry;
export { processHealthData };
export { getWaterIntake };
export { getWaterIntakeByDateRange };
export { upsertWaterIntake };
export { logWaterIntakeAmount };
export { getWaterIntakeEntryById };
export { updateWaterIntake };
export { deleteWaterIntake };
export { upsertCheckInMeasurements };
export { getCheckInMeasurements };
export { getLatestCheckInMeasurementsOnOrBeforeDate };
export { updateCheckInMeasurements };
export { deleteCheckInMeasurements };
export { getCustomCategories };
export { createCustomCategory };
export { updateCustomCategory };
export { deleteCustomCategory };
export { getCustomMeasurementEntries };
export { getCustomMeasurementEntriesByDate };
export { getLatestManualCustomEntriesOnOrBeforeDate };
export { getCheckInMeasurementsByDateRange };
export { getCustomMeasurementsByDateRange };
export { upsertCustomMeasurementEntry };
export { deleteCustomMeasurementEntry };
export { getMostRecentMeasurement };
export { processSleepEntry };
export { updateSleepEntry };
export { getOrCreateCustomCategory };
export { resolveHealthEntryDate };
export {
  clusterSleepStagesByGap,
  getPrimarySleepStageCluster,
  recomputeSleepAggregatesFromStages,
  sumAsleepSeconds,
} from '../utils/sleepStageAggregates.js';

// ── Water Intake Entries service functions ───────────────────────────────

async function getWaterIntakeLog(
  authenticatedUserId: string,
  targetUserId: string,
  date: string
) {
  try {
    const logEntries = await measurementRepository.getWaterIntakeLogByDate(
      targetUserId,
      date
    );
    return logEntries || [];
  } catch (error) {
    log(
      'error',
      `Error fetching water intake log for user ${targetUserId} on ${date} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

async function deleteWaterIntakeLogEntry(
  authenticatedUserId: string,
  actingUserId: string,
  logId: string
) {
  try {
    // 1. Verify ownership
    const ownerId = await measurementRepository.getWaterIntakeLogEntryOwnerId(
      logId,
      authenticatedUserId
    );
    if (!ownerId) {
      throw new Error('Water intake log entry not found.');
    }
    if (ownerId !== authenticatedUserId) {
      throw new Error(
        'Forbidden: You do not have permission to delete this water intake log entry.'
      );
    }

    // 2. Delete the log entry and get the ml amount + date + source
    const deleted = await measurementRepository.deleteWaterIntakeLog(
      logId,
      authenticatedUserId
    );
    if (!deleted) {
      throw new Error('Water intake log entry not found.');
    }

    // 3. If linked to a food entry, delete it as well (#2115)
    if (deleted.food_entry_id) {
      await foodRepository
        .deleteFoodEntry(deleted.food_entry_id, authenticatedUserId)
        .catch((err: unknown) => {
          log(
            'warn',
            `Could not delete linked food entry ${deleted.food_entry_id}:`,
            err
          );
        });
    }

    if (deleted.food_entry_meal_id) {
      await deleteLoggedDrinkMeal(
        authenticatedUserId,
        actingUserId,
        deleted.food_entry_meal_id
      );
    }

    // 4. Recompute the daily total from what's left in water_intake_entries
    // (SUM-from-source-of-truth), rather than subtracting the deleted row's
    // amount as an incremental delta.
    await measurementRepository.recomputeWaterAggregateForUser(
      authenticatedUserId,
      actingUserId,
      deleted.entry_date,
      deleted.source || 'manual'
    );

    return { message: 'Water intake log entry deleted successfully.' };
  } catch (error) {
    log(
      'error',
      `Error deleting water intake log entry ${logId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

export { getWaterIntakeLog };
export { deleteWaterIntakeLogEntry };

async function updateWaterIntakeLogTime(
  logId: string,
  loggedAt: string,
  authenticatedUserId: string
) {
  const ownerId = await measurementRepository.getWaterIntakeLogEntryOwnerId(
    logId,
    authenticatedUserId
  );
  if (!ownerId) {
    throw new Error('Water intake log entry not found or access denied');
  }

  try {
    return await withTransaction(
      { targetUserId: authenticatedUserId },
      async (client) => {
        const updated = await measurementRepository.updateWaterIntakeLogTime(
          logId,
          authenticatedUserId,
          loggedAt,
          client
        );
        if (!updated) {
          throw new Error('Water intake log entry not found');
        }

        if (updated.food_entry_id) {
          const tz = await loadUserTimezoneWithClient(
            client,
            authenticatedUserId
          );
          const { hour, minute } = instantHourMinute(loggedAt, tz);
          const entryTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
          const foodUpdated = await foodRepository.updateFoodEntryTime(
            updated.food_entry_id,
            authenticatedUserId,
            entryTime,
            client
          );
          if (!foodUpdated) {
            throw new Error(
              `Linked food entry ${updated.food_entry_id} not found or update failed`
            );
          }
        }

        return updated;
      }
    );
  } catch (err) {
    log('error', `Error updating water intake log time for ${logId}:`, err);
    throw err;
  }
}

export { updateWaterIntakeLogTime };

async function getFirstMeasurementDay(userId: string): Promise<string | null> {
  try {
    return await measurementRepository.getFirstMeasurementDay(userId);
  } catch (error) {
    log(
      'error',
      `Error fetching the first measurement day for user ${userId}:`,
      error
    );
    throw error;
  }
}

export default {
  getFirstMeasurementDay,
  processHealthData,
  getWaterIntake,
  getWaterIntakeByDateRange,
  upsertWaterIntake,
  logWaterIntakeAmount,
  getWaterIntakeEntryById,
  updateWaterIntake,
  deleteWaterIntake,
  getWaterIntakeLog,
  deleteWaterIntakeLogEntry,
  updateWaterIntakeLogTime,
  upsertCheckInMeasurements,
  getCheckInMeasurements,
  getLatestCheckInMeasurementsOnOrBeforeDate,
  updateCheckInMeasurements,
  deleteCheckInMeasurements,
  getCustomCategories,
  createCustomCategory,
  updateCustomCategory,
  deleteCustomCategory,
  getRoutinesForDay,
  logRoutine,
  getCustomMeasurementEntries,
  getCustomMeasurementEntriesByDate,
  getCustomMeasurementTimelineEntries,
  getCustomMeasurementEntriesByDateRange,
  getLatestManualCustomEntriesOnOrBeforeDate,
  getCheckInMeasurementsByDateRange,
  getCustomMeasurementsByDateRange,
  upsertCustomMeasurementEntry,
  deleteCustomMeasurementEntry,
  getMostRecentMeasurement,
  processSleepEntry,
  updateSleepEntry,
  getSleepEntriesByUserIdAndDateRange,
  deleteSleepEntry,
  getOrCreateCustomCategory,
  resolveHealthEntryDate,
};
