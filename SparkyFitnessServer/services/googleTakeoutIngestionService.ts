import {
  GOOGLE_TAKEOUT_SOURCE,
  type GoogleTakeoutCategory,
  type GoogleTakeoutCategoryCounts,
  type GoogleTakeoutFilePayload,
  type GoogleTakeoutImportRequest,
  type GoogleTakeoutImportResponse,
  type GoogleTakeoutPreviewResponse,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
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

async function loadExistingDaysByDomain(
  userId: string,
  actingUserId: string,
  minDate: string,
  maxDate: string
): Promise<{
  checkInDays: Set<string>;
  sleepDays: Set<string>;
  workoutDays: Set<string>;
}> {
  const client = await getClient(userId, actingUserId);
  try {
    const [checkInRes, sleepRes, workoutRes] = await Promise.all([
      client.query(
        `SELECT DISTINCT entry_date::text AS entry_date
         FROM check_in_measurements
         WHERE user_id = $1 AND entry_date BETWEEN $2::date AND $3::date`,
        [userId, minDate, maxDate]
      ),
      client.query(
        `SELECT DISTINCT entry_date::text AS entry_date
         FROM sleep_entries
         WHERE user_id = $1 AND entry_date BETWEEN $2::date AND $3::date`,
        [userId, minDate, maxDate]
      ),
      client.query(
        `SELECT DISTINCT entry_date::text AS entry_date
         FROM exercise_entries
         WHERE user_id = $1 AND entry_date BETWEEN $2::date AND $3::date`,
        [userId, minDate, maxDate]
      ),
    ]);

    return {
      checkInDays: new Set(
        checkInRes.rows.map((r: { entry_date: string }) =>
          r.entry_date.slice(0, 10)
        )
      ),
      sleepDays: new Set(
        sleepRes.rows.map((r: { entry_date: string }) =>
          r.entry_date.slice(0, 10)
        )
      ),
      workoutDays: new Set(
        workoutRes.rows.map((r: { entry_date: string }) =>
          r.entry_date.slice(0, 10)
        )
      ),
    };
  } finally {
    client.release();
  }
}

export async function executeGoogleTakeoutImport(
  userId: string,
  request: GoogleTakeoutImportRequest,
  userTimezone: string,
  authenticatedUserId?: string
): Promise<GoogleTakeoutImportResponse> {
  const actor = authenticatedUserId ?? userId;
  const parsed = parseGoogleTakeoutFiles(request.files, userTimezone);
  const selected = new Set<GoogleTakeoutCategory>(request.categories);

  const imported = emptyCounts();
  const skipped = emptyCounts();
  const errors: string[] = [];

  const filtered = parsed.records.filter((r) => {
    if (!selected.has(r.category)) return false;
    if (request.startDate && r.date < request.startDate) return false;
    if (request.endDate && r.date > request.endDate) return false;
    return true;
  });

  if (filtered.length === 0) {
    return { imported, skipped, errors };
  }

  let toIngest: NormalizedTakeoutHealthRecord[] = filtered;

  if (request.conflictPolicy === 'skip_existing') {
    const minDate = filtered.reduce(
      (min, r) => (r.date < min ? r.date : min),
      filtered[0].date
    );
    const maxDate = filtered.reduce(
      (max, r) => (r.date > max ? r.date : max),
      filtered[0].date
    );
    const existing = await loadExistingDaysByDomain(
      userId,
      actor,
      minDate,
      maxDate
    );

    toIngest = [];
    for (const rec of filtered) {
      const isConflict =
        (rec.category === 'sleep' && existing.sleepDays.has(rec.date)) ||
        (rec.category === 'workouts' && existing.workoutDays.has(rec.date)) ||
        (rec.category === 'measurements' && existing.checkInDays.has(rec.date));

      if (isConflict) {
        skipped[rec.category] += 1;
      } else {
        toIngest.push(rec);
      }
    }
  }

  // Batch into chunks of 200 records to keep memory and transaction sizes bounded
  const BATCH_SIZE = 200;
  for (let i = 0; i < toIngest.length; i += BATCH_SIZE) {
    const batch = toIngest.slice(i, i + BATCH_SIZE);
    const payloads = batch.map((r) => ({
      ...r.payload,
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
      // Attribute batch outcomes proportionally by category
      if (processedCount > 0 && skippedCount === 0) {
        for (const rec of batch) imported[rec.category] += 1;
      } else if (skippedCount > 0 && processedCount === 0) {
        for (const rec of batch) skipped[rec.category] += 1;
      } else {
        for (const rec of batch) imported[rec.category] += 1;
      }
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

  return { imported, skipped, errors };
}
