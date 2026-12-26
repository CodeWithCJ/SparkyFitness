import {
  GOOGLE_TAKEOUT_SOURCE,
  type GoogleTakeoutCategory,
  type GoogleTakeoutCategoryCounts,
  type GoogleTakeoutFilePayload,
  type GoogleTakeoutImportRequest,
  type GoogleTakeoutImportResponse,
  type GoogleTakeoutPreviewResponse,
} from '@workspace/shared';
import { withClient } from '../db/clientScope.js';
import { log } from '../config/logging.js';
import { ValidationError } from '../utils/errors.js';
import measurementService from './measurementService.js';
import {
  parseGoogleTakeoutFiles,
  type NormalizedTakeoutHealthRecord,
} from './googleTakeoutParserService.js';

function emptyCounts(): GoogleTakeoutCategoryCounts {
  return {
    steps: 0,
    measurements: 0,
    sleep: 0,
    workouts: 0,
    heart_rate: 0,
    hydration: 0,
    calories: 0,
  };
}

export function previewGoogleTakeout(
  files: GoogleTakeoutFilePayload[],
  userTimezone: string
): GoogleTakeoutPreviewResponse {
  const parsed = parseGoogleTakeoutFiles(files, userTimezone);
  return {
    detectedFormat: parsed.detectedFormat,
    filesRecognized: parsed.filesRecognized,
    filesIgnored: parsed.filesIgnored,
    minDate: parsed.minDate,
    maxDate: parsed.maxDate,
    counts: parsed.counts,
    warnings: parsed.warnings,
  };
}

const CHECK_IN_FIELD_BY_TYPE: Record<string, string> = {
  steps: 'steps',
  weight: 'weight',
  body_fat: 'body_fat_percentage',
  height: 'height',
  bmr: 'bmr',
  resting_heart_rate: 'resting_heart_rate',
};

interface ExistingDomainState {
  checkInDays: Set<string>;
  nonTakeoutCheckInFields: Map<string, Set<string>>;
  sleepDays: Set<string>;
  nonTakeoutSleepDays: Set<string>;
  workoutDays: Set<string>;
}

async function loadExistingDomainState(
  userId: string,
  actingUserId: string,
  minDate: string,
  maxDate: string
): Promise<ExistingDomainState> {
  return withClient(
    { targetUserId: userId, actorUserId: actingUserId },
    async (client) => {
      const checkInRes = await client.query<{
        entry_date: string;
        steps: number | null;
        weight: number | null;
        body_fat_percentage: number | null;
        height: number | null;
        bmr: number | null;
        resting_heart_rate: number | null;
        sources: Record<string, string> | null;
      }>(
        `SELECT m.entry_date::text AS entry_date,
                m.steps,
                m.weight,
                m.body_fat_percentage,
                m.height,
                m.bmr,
                m.resting_heart_rate,
                (
                  SELECT jsonb_object_agg(s.field, s.source)
                  FROM check_in_measurement_sources s
                  WHERE s.check_in_measurement_id = m.id
                ) AS sources
         FROM check_in_measurements m
         WHERE m.user_id = $1 AND m.entry_date BETWEEN $2::date AND $3::date`,
        [userId, minDate, maxDate]
      );

      const sleepRes = await client.query<{
        entry_date: string;
        source: string | null;
      }>(
        `SELECT entry_date::text AS entry_date, source
         FROM sleep_entries
         WHERE user_id = $1 AND entry_date BETWEEN $2::date AND $3::date`,
        [userId, minDate, maxDate]
      );

      const workoutRes = await client.query<{ entry_date: string }>(
        `SELECT DISTINCT entry_date::text AS entry_date
         FROM exercise_entries
         WHERE user_id = $1 AND entry_date BETWEEN $2::date AND $3::date`,
        [userId, minDate, maxDate]
      );

      const checkInDays = new Set<string>();
      const nonTakeoutCheckInFields = new Map<string, Set<string>>();
      const trackedFields = [
        'steps',
        'weight',
        'body_fat_percentage',
        'height',
        'bmr',
        'resting_heart_rate',
      ] as const;

      for (const row of checkInRes.rows) {
        const day = row.entry_date.slice(0, 10);
        checkInDays.add(day);
        const sources = row.sources ?? {};
        const nonTakeout = new Set<string>();
        for (const field of trackedFields) {
          if (row[field] !== null && row[field] !== undefined) {
            if (sources[field] !== GOOGLE_TAKEOUT_SOURCE) {
              nonTakeout.add(field);
            }
          }
        }
        if (nonTakeout.size > 0) {
          nonTakeoutCheckInFields.set(day, nonTakeout);
        }
      }

      const sleepDays = new Set<string>();
      const nonTakeoutSleepDays = new Set<string>();
      for (const row of sleepRes.rows) {
        const day = row.entry_date.slice(0, 10);
        sleepDays.add(day);
        if (row.source !== GOOGLE_TAKEOUT_SOURCE) {
          nonTakeoutSleepDays.add(day);
        }
      }

      const workoutDays = new Set(
        workoutRes.rows.map((r) => r.entry_date.slice(0, 10))
      );

      return {
        checkInDays,
        nonTakeoutCheckInFields,
        sleepDays,
        nonTakeoutSleepDays,
        workoutDays,
      };
    }
  );
}

export async function executeGoogleTakeoutImport(
  userId: string,
  request: GoogleTakeoutImportRequest,
  userTimezone: string,
  authenticatedUserId?: string
): Promise<GoogleTakeoutImportResponse> {
  const actor = authenticatedUserId ?? userId;
  const selected = new Set<GoogleTakeoutCategory>(request.categories);
  const parsed = parseGoogleTakeoutFiles(request.files, userTimezone, {
    categories: selected,
    startDate: request.startDate,
    endDate: request.endDate,
  });

  if (parsed.truncated) {
    throw new ValidationError(
      'Selected Takeout records exceed the per-request limit (25,000). Please narrow your date range or selected categories.'
    );
  }

  const imported = emptyCounts();
  const skipped = emptyCounts();
  const errors: string[] = [];

  const filtered = parsed.records;

  if (filtered.length === 0) {
    return { imported, skipped, errors };
  }

  const minDate = filtered.reduce(
    (min, r) => (r.date < min ? r.date : min),
    filtered[0].date
  );
  const maxDate = filtered.reduce(
    (max, r) => (r.date > max ? r.date : max),
    filtered[0].date
  );
  const existing = await loadExistingDomainState(
    userId,
    actor,
    minDate,
    maxDate
  );

  const toIngest: NormalizedTakeoutHealthRecord[] = [];
  for (const rec of filtered) {
    if (request.conflictPolicy === 'skip_existing') {
      const isConflict =
        (rec.category === 'sleep' && existing.sleepDays.has(rec.date)) ||
        (rec.category === 'workouts' && existing.workoutDays.has(rec.date)) ||
        ((rec.category === 'measurements' || rec.category === 'steps') &&
          existing.checkInDays.has(rec.date));
      if (isConflict) {
        skipped[rec.category] += 1;
        continue;
      }
    } else {
      // overwrite_takeout: preserve non-Takeout values regardless of source ranking
      const payloadType = String(rec.payload.type ?? '');
      const checkInField = CHECK_IN_FIELD_BY_TYPE[payloadType];
      if (
        checkInField &&
        existing.nonTakeoutCheckInFields.get(rec.date)?.has(checkInField)
      ) {
        skipped[rec.category] += 1;
        continue;
      }
      if (
        rec.category === 'sleep' &&
        existing.nonTakeoutSleepDays.has(rec.date)
      ) {
        skipped[rec.category] += 1;
        continue;
      }
    }
    toIngest.push(rec);
  }

  // Group by category and batch into chunks of 200 so per-record outcomes are exact
  const byCategory = new Map<
    GoogleTakeoutCategory,
    NormalizedTakeoutHealthRecord[]
  >();
  for (const rec of toIngest) {
    const list = byCategory.get(rec.category) ?? [];
    list.push(rec);
    byCategory.set(rec.category, list);
  }

  const BATCH_SIZE = 200;
  for (const [category, catRecords] of byCategory.entries()) {
    for (let i = 0; i < catRecords.length; i += BATCH_SIZE) {
      const batch = catRecords.slice(i, i + BATCH_SIZE);
      const payloads = batch.map((r) => ({
        ...r.payload,
        ...(request.conflictPolicy === 'overwrite_takeout' &&
        r.payload.type === 'total_calories'
          ? { timestamp: new Date().toISOString() }
          : {}),
        source: GOOGLE_TAKEOUT_SOURCE,
      }));

      try {
        const result = await measurementService.processHealthData(
          payloads,
          userId,
          actor
        );
        const processedCount = result?.processed?.length ?? 0;
        const skippedCount = result?.skipped?.length ?? 0;
        if (result?.errors && result.errors.length > 0) {
          for (const err of result.errors) {
            errors.push(typeof err === 'string' ? err : JSON.stringify(err));
          }
        }
        imported[category] += processedCount;
        skipped[category] += skippedCount;
      } catch (err) {
        log(
          'error',
          `Google Takeout batch import failed for user ${userId}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        errors.push(
          err instanceof Error ? err.message : 'Failed to import batch'
        );
      }
    }
  }

  return { imported, skipped, errors };
}
