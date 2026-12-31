import {
  RECOVERY_LOOKBACK_DAYS,
  addDays,
  classifyActivitySport,
  computeMuscleRecovery,
  instantToDay,
  isPlannedEntryRow,
  type MuscleRecoveryResponse,
  type RecoveryEntry,
} from '@workspace/shared';
import {
  getMuscleRecoveryRows,
  type MuscleRecoveryRow,
} from '../models/muscleRecoveryRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import heartRateZoneService from './heartRateZoneService.js';

function toRecoveryEntry(row: MuscleRecoveryRow): RecoveryEntry {
  return {
    entry_date: row.entry_date,
    entry_time: row.entry_time,
    record_timezone: row.record_timezone,
    exercise_name: row.exercise_name ?? undefined,
    category: row.category,
    sport: classifyActivitySport({
      exerciseName: row.exercise_name,
      category: row.category,
      notes: row.notes,
      providerName: row.provider_name,
      detailData: row.detail_data,
      exerciseSourceId: row.exercise_source_id,
    }).sport,
    source: row.source,
    calorie_link_id: row.calorie_link_id,
    calorie_link_role: row.calorie_link_role,
    exercise_primary_muscles: row.exercise_primary_muscles,
    exercise_secondary_muscles: row.exercise_secondary_muscles,
    durationMinutes: Number(row.duration_minutes),
    avgHeartRate:
      row.avg_heart_rate === null ? null : Number(row.avg_heart_rate),
    zoneSeconds: row.zone_seconds,
    sets: row.sets,
    sessionHasCompletedSets:
      row.session?.sets.some((set) => Boolean(set.completed_at)) ?? false,
    sessionIsLive:
      Boolean(row.session) &&
      !row.session?.finished_at &&
      Boolean(row.session?.sets.some((set) => Boolean(set.started_at))),
  };
}

/**
 * How recovered each muscle is right now, and the diary entries it was read
 * from. This only loads the diary; the rules are the shared
 * `utils/muscleRecovery.ts`. A plan-prefilled workout nobody has started is
 * not work done.
 */
export async function loadMuscleRecovery(
  userId: string,
  authenticatedUserId: string,
  now: Date = new Date()
): Promise<{ recovery: MuscleRecoveryResponse; entries: RecoveryEntry[] }> {
  const timezone = await loadUserTimezone(userId);
  const today = instantToDay(now, timezone);
  const [rows, zones] = await Promise.all([
    getMuscleRecoveryRows(
      userId,
      authenticatedUserId,
      addDays(today, -RECOVERY_LOOKBACK_DAYS),
      today
    ),
    heartRateZoneService.resolveZonesForUser(userId),
  ]);
  const entries = rows
    .filter((row) => !isPlannedEntryRow(row))
    .map(toRecoveryEntry);
  return {
    recovery: computeMuscleRecovery(entries, {
      now,
      timezone,
      zoneFloors: zones.floors,
    }),
    entries,
  };
}

export async function getMuscleRecovery(
  userId: string,
  authenticatedUserId: string,
  now: Date = new Date()
): Promise<MuscleRecoveryResponse> {
  return (await loadMuscleRecovery(userId, authenticatedUserId, now)).recovery;
}
