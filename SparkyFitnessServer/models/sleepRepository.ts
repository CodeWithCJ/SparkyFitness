import { getClient } from '../db/poolManager.js';
import { withTransaction, type TransactionClient } from '../db/clientScope.js';
import {
  assertRecoveryV4SnapshotPolicies,
  lockRecoveryV4Snapshots,
} from './recoveryV4MorningRepository.js';
import { log } from '../config/logging.js';
import { rescoreSleepEntry } from './sleepScoreRepository.js';
import {
  SLEEP_STAGE_CLUSTER_GAP_MS,
  sleepStageMergeWindow,
  scoredStageRemaindersOutsideWindow,
} from '../utils/sleepStageAggregates.js';
import {
  assertSleepStageCount,
  MAX_SLEEP_STAGES_PER_ENTRY,
} from '../utils/sleepStageLimits.js';

/** The day's main sleep order (#4126); see `utils/mainSleepOrderSql.ts`. */
export { MAIN_SLEEP_ORDER_SQL } from '../utils/mainSleepOrderSql.js';

export interface SleepEntryUpsertInput {
  id?: string;
  entry_date: string;
  bedtime: Date | string | null;
  wake_time: Date | string | null;
  duration_in_seconds: number;
  time_asleep_in_seconds?: number | null;
  sleep_score?: number | null;
  source: string;
  deep_sleep_seconds?: number | null;
  light_sleep_seconds?: number | null;
  rem_sleep_seconds?: number | null;
  awake_sleep_seconds?: number | null;
  average_spo2_value?: number | null;
  lowest_spo2_value?: number | null;
  highest_spo2_value?: number | null;
  average_respiration_value?: number | null;
  lowest_respiration_value?: number | null;
  highest_respiration_value?: number | null;
  awake_count?: number | null;
  avg_sleep_stress?: number | null;
  restless_moments_count?: number | null;
  avg_overnight_hrv?: number | null;
  body_battery_change?: number | null;
  resting_heart_rate?: number | null;
  record_timezone?: string | null;
  record_utc_offset_minutes?: number | null;
  [key: string]: unknown;
}

export interface SleepStageEventInput {
  stage_type: string;
  start_time: Date | string;
  end_time: Date | string;
  duration_in_seconds: number;
  [key: string]: unknown;
}

/** An entry handed to processSleepEntry: the upsert fields plus its stage events. */
export interface SleepEntryInput extends SleepEntryUpsertInput {
  bedtime: Date | string;
  wake_time: Date | string;
  stage_events?: SleepStageEventInput[] | null;
}

export interface SleepEntryUpsertOptions {
  // When true, an incoming null HRV / resting heart rate keeps the stored value
  // instead of overwriting it. Only syncs that fetch these separately from the
  // sleep record (and can fail to) should opt in.
  keepExistingBiometrics?: boolean;
  // Sparky's own sleep score is worked out after the write; a caller that
  // rescores once itself afterwards (processSleepEntry, through its aggregate
  // update) turns this off to avoid scoring the same night twice.
  rescore?: boolean;
  // The sync processor recomputes these fields from merged, persistent stages
  // in the same transaction. An identical replay must not bump updated_at.
  deferStageAggregates?: boolean;
  // When true, the write is always a new session of its night and source,
  // never matched to a stored one. For a source that clears a night before
  // storing it again and knows a record is separate, such as a Garmin nap,
  // which can end less than the 4-hour match window from the night.
  newSession?: boolean;
}

/** The totals `updateSleepEntryAggregates` stores, worked out from a night's stages. */
export interface SleepAggregatesInput {
  bedtime: Date | string | null;
  wake_time: Date | string | null;
  duration_in_seconds: number;
  time_asleep_in_seconds: number;
  deep_sleep_seconds: number;
  light_sleep_seconds: number;
  rem_sleep_seconds: number;
  awake_sleep_seconds: number;
}

/** Which stored entry a sleep write updates, best match first. */
const SAME_SESSION_SQL = `SELECT id, duration_in_seconds
     FROM sleep_entries
     WHERE user_id = $1
       AND entry_date = $2
       AND source = $3
       AND (
         $4::timestamptz IS NULL OR $5::timestamptz IS NULL
         OR bedtime IS NULL OR wake_time IS NULL
         OR (bedtime <= $5::timestamptz + make_interval(secs => $6)
             AND wake_time >= $4::timestamptz - make_interval(secs => $6))
       )
     ORDER BY
       COALESCE(EXTRACT(EPOCH FROM LEAST(wake_time, $5::timestamptz) - GREATEST(bedtime, $4::timestamptz)), 0) DESC,
       updated_at DESC NULLS LAST,
       id
     LIMIT 1`;

/**
 * Finds the stored entry a write for this session belongs to: same night and
 * source, and no more than the stage cluster gap (4 hours) apart, so a re-sync
 * or a partial fragment of a night updates it while a nap gets its own entry
 * (#3240). The closest one wins when several qualify. Without times on either
 * side the night and source alone decide, as before.
 *
 * Takes a transaction-scoped lock on the night and source first, so two
 * overlapping writes of one session cannot both insert. Call inside a
 * transaction.
 */
/** The transaction-scoped lock on one night and source that every session write takes. */
async function lockSleepNight(
  client: TransactionClient,
  userId: string,
  entryDate: string,
  source: string
): Promise<void> {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('sleep-entry:' || $1 || ':' || $2::date::text || ':' || $3))",
    [userId, entryDate, source]
  );
}

async function findSameSessionEntryId(
  client: TransactionClient,
  userId: string,
  entryDate: string,
  source: string,
  bedtime: Date | string | null | undefined,
  wakeTime: Date | string | null | undefined
): Promise<string | undefined> {
  await lockSleepNight(client, userId, entryDate, source);
  const result = await client.query(
    `${SAME_SESSION_SQL}
     FOR UPDATE`,
    [
      userId,
      entryDate,
      source,
      bedtime ?? null,
      wakeTime ?? null,
      SLEEP_STAGE_CLUSTER_GAP_MS / 1000,
    ]
  );
  return result.rows[0]?.id;
}

/** The entry a write for this session would update, without locking it. */
async function findSameSessionEntry(
  userId: string,
  entryDate: string,
  source: string,
  bedtime: string,
  wakeTime: string
): Promise<
  { id: string; duration_in_seconds: number | string | null } | undefined
> {
  const client = await getClient(userId);
  try {
    const result = await client.query(SAME_SESSION_SQL, [
      userId,
      entryDate,
      source,
      bedtime,
      wakeTime,
      SLEEP_STAGE_CLUSTER_GAP_MS / 1000,
    ]);
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function upsertSleepEntry(
  userId: string,
  _actingUserId: string,
  sleepEntryData: SleepEntryUpsertInput,
  options: SleepEntryUpsertOptions = {},
  client?: TransactionClient
): Promise<{ id: string; created: boolean } & Record<string, unknown>> {
  const keepBiometrics = options.keepExistingBiometrics === true;
  const save = async (client: TransactionClient) => {
    const {
      id, // Optional: if provided, attempt to update
      entry_date,
      bedtime,
      wake_time,
      duration_in_seconds,
      time_asleep_in_seconds,
      sleep_score,
      source,
      deep_sleep_seconds,
      light_sleep_seconds,
      rem_sleep_seconds,
      awake_sleep_seconds,
      average_spo2_value,
      lowest_spo2_value,
      highest_spo2_value,
      average_respiration_value,
      lowest_respiration_value,
      highest_respiration_value,
      awake_count,
      avg_sleep_stress,
      restless_moments_count,
      avg_overnight_hrv,
      body_battery_change,
      resting_heart_rate,
      record_timezone,
      record_utc_offset_minutes,
    } = sleepEntryData;
    let sleepEntryId: string | undefined = id;
    if (!sleepEntryId && options.newSession) {
      await lockSleepNight(client, userId, entry_date, source);
    } else if (!sleepEntryId) {
      sleepEntryId = await findSameSessionEntryId(
        client,
        userId,
        entry_date,
        source,
        bedtime,
        wake_time
      );
    }
    const created = !sleepEntryId;
    if (sleepEntryId) {
      // Attempt to update existing entry. The recording-zone columns use
      // COALESCE so a payload without zone metadata (older mobile client,
      // provider fallback branch) preserves a previously captured zone
      // instead of erasing it; clearing to NULL is only possible through
      // updateSleepEntry's explicit-null path.
      //
      // The measurements below are optional per source (one sends SpO2,
      // another only HRV). A field the payload leaves out keeps its stored
      // value, so a re-sync with less detail does not erase it; an explicit
      // null still clears it.
      const sentFields = Object.keys(sleepEntryData).filter(
        (key) =>
          sleepEntryData[key as keyof SleepEntryUpsertInput] !== undefined
      );
      const ifSent = (column: string, value: string) =>
        `CASE WHEN '${column}' = ANY($28::text[]) THEN ${value} ELSE sleep_entries.${column} END`;
      // When a sync replaces a biometric average without supplying new extrema
      // (e.g. a single sample or daily average), clear stale min/max bounds so
      // they cannot contradict the new average; when the average itself is
      // absent or null (failed read), preserve stored extrema.
      const ifSentOrClearedByAvg = (
        column: string,
        value: string,
        avgColumn: string,
        avgParam: string
      ) =>
        `CASE WHEN '${column}' = ANY($28::text[]) THEN ${value} WHEN '${avgColumn}' = ANY($28::text[]) AND ${avgParam} IS NOT NULL THEN NULL ELSE sleep_entries.${column} END`;
      const stageAggregates = {
        bedtime: '$4',
        wake_time: '$5',
        duration_in_seconds: '$6',
        time_asleep_in_seconds: '$7',
        deep_sleep_seconds: '$10',
        light_sleep_seconds: '$11',
        rem_sleep_seconds: '$12',
        awake_sleep_seconds: '$13',
      };
      const updates = {
        entry_date: '$3',
        ...Object.fromEntries(
          Object.entries(stageAggregates).map(([field, value]) => [
            field,
            options.deferStageAggregates
              ? `COALESCE(sleep_entries.${field}, ${value})`
              : value,
          ])
        ),
        sleep_score: 'COALESCE($8, sleep_entries.sleep_score)',
        source: '$9::varchar',
        average_spo2_value: ifSent(
          'average_spo2_value',
          keepBiometrics
            ? 'COALESCE($14, sleep_entries.average_spo2_value)'
            : '$14'
        ),
        lowest_spo2_value: ifSentOrClearedByAvg(
          'lowest_spo2_value',
          keepBiometrics
            ? 'CASE WHEN $14 IS NOT NULL THEN $15 ELSE COALESCE($15, sleep_entries.lowest_spo2_value) END'
            : '$15',
          'average_spo2_value',
          '$14'
        ),
        highest_spo2_value: ifSentOrClearedByAvg(
          'highest_spo2_value',
          keepBiometrics
            ? 'CASE WHEN $14 IS NOT NULL THEN $16 ELSE COALESCE($16, sleep_entries.highest_spo2_value) END'
            : '$16',
          'average_spo2_value',
          '$14'
        ),
        average_respiration_value: ifSent(
          'average_respiration_value',
          keepBiometrics
            ? 'COALESCE($17, sleep_entries.average_respiration_value)'
            : '$17'
        ),
        lowest_respiration_value: ifSentOrClearedByAvg(
          'lowest_respiration_value',
          keepBiometrics
            ? 'CASE WHEN $17 IS NOT NULL THEN $18 ELSE COALESCE($18, sleep_entries.lowest_respiration_value) END'
            : '$18',
          'average_respiration_value',
          '$17'
        ),
        highest_respiration_value: ifSentOrClearedByAvg(
          'highest_respiration_value',
          keepBiometrics
            ? 'CASE WHEN $17 IS NOT NULL THEN $19 ELSE COALESCE($19, sleep_entries.highest_respiration_value) END'
            : '$19',
          'average_respiration_value',
          '$17'
        ),
        awake_count: ifSent('awake_count', '$20'),
        avg_sleep_stress: ifSent('avg_sleep_stress', '$21'),
        restless_moments_count: ifSent('restless_moments_count', '$22'),
        avg_overnight_hrv: ifSent(
          'avg_overnight_hrv',
          keepBiometrics
            ? 'COALESCE($23, sleep_entries.avg_overnight_hrv)'
            : '$23'
        ),
        body_battery_change: ifSent('body_battery_change', '$24'),
        resting_heart_rate: ifSent(
          'resting_heart_rate',
          keepBiometrics
            ? 'COALESCE($25, sleep_entries.resting_heart_rate)'
            : '$25'
        ),
        record_timezone: 'COALESCE($26, record_timezone)',
        record_utc_offset_minutes: 'COALESCE($27, record_utc_offset_minutes)',
      };
      const assignments = Object.entries(updates);
      const updateQuery = `
                UPDATE sleep_entries
                SET
                    ${assignments.map(([field, value]) => `${field} = ${value}`).join(',\n                    ')},
                    updated_at = CASE WHEN
                      ROW(${Object.keys(updates).join(', ')}) IS DISTINCT FROM
                      ROW(${Object.values(updates).join(', ')})
                    THEN CURRENT_TIMESTAMP ELSE updated_at END
                WHERE id = $1 AND user_id = $2
                RETURNING id;
            `;
      const updateResult = await client.query(updateQuery, [
        sleepEntryId,
        userId,
        entry_date,
        bedtime,
        wake_time,
        duration_in_seconds,
        time_asleep_in_seconds,
        sleep_score,
        source,
        deep_sleep_seconds,
        light_sleep_seconds,
        rem_sleep_seconds,
        awake_sleep_seconds,
        average_spo2_value,
        lowest_spo2_value,
        highest_spo2_value,
        average_respiration_value,
        lowest_respiration_value,
        highest_respiration_value,
        awake_count,
        avg_sleep_stress,
        restless_moments_count,
        avg_overnight_hrv,
        body_battery_change,
        resting_heart_rate,
        record_timezone,
        record_utc_offset_minutes,
        sentFields,
      ]);
      if (updateResult.rows.length > 0) {
        sleepEntryId = updateResult.rows[0].id;
        log('info', `Updated sleep entry ${sleepEntryId} for user ${userId}.`);
      } else {
        // An explicit id that doesn't belong to this user, or a matched
        // session that vanished under the lock: nothing to update.
        throw new Error(`Failed to update sleep entry ${sleepEntryId}.`);
      }
    } else {
      // A new session for this night and source: a nap, or a second manual
      // session. findSameSessionEntryId holds the lock, so a concurrent write
      // of the same session waits and then updates this row instead.
      const insertQuery = `
                INSERT INTO sleep_entries (user_id, entry_date, bedtime, wake_time, duration_in_seconds, time_asleep_in_seconds, sleep_score, source, deep_sleep_seconds, light_sleep_seconds, rem_sleep_seconds, awake_sleep_seconds, average_spo2_value, lowest_spo2_value, highest_spo2_value, average_respiration_value, lowest_respiration_value, highest_respiration_value, awake_count, avg_sleep_stress, restless_moments_count, avg_overnight_hrv, body_battery_change, resting_heart_rate, record_timezone, record_utc_offset_minutes)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)
                RETURNING id;
            `;
      const insertResult = await client.query(insertQuery, [
        userId,
        entry_date,
        bedtime,
        wake_time,
        duration_in_seconds,
        time_asleep_in_seconds,
        sleep_score,
        source,
        deep_sleep_seconds,
        light_sleep_seconds,
        rem_sleep_seconds,
        awake_sleep_seconds,
        average_spo2_value,
        lowest_spo2_value,
        highest_spo2_value,
        average_respiration_value,
        lowest_respiration_value,
        highest_respiration_value,
        awake_count,
        avg_sleep_stress,
        restless_moments_count,
        avg_overnight_hrv,
        body_battery_change,
        resting_heart_rate,
        record_timezone,
        record_utc_offset_minutes,
      ]);
      sleepEntryId = insertResult.rows[0].id;
      log('info', `Saved sleep entry ${sleepEntryId} for user ${userId}.`);
    }
    return { ...sleepEntryData, id: sleepEntryId as string, created };
  };
  if (client) return save(client);
  const result = await withTransaction({ targetUserId: userId }, save);
  if (options.rescore !== false) await rescoreSleepEntry(userId, result.id);
  return result;
}

function normalizeSleepStageEventData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sleepStageEventData: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any
) {
  const normalized = { ...sleepStageEventData };
  const { stage_type, start_time, duration_in_seconds } = normalized;
  let { end_time } = normalized;
  if (!end_time && start_time && duration_in_seconds) {
    const start = new Date(start_time);
    end_time = new Date(
      start.getTime() + duration_in_seconds * 1000
    ).toISOString();
    log(
      'info',
      `[sleepRepository] Derived missing end_time (${end_time}) for stage ${stage_type} at ${start_time} for user ${userId}`
    );
  }
  normalized.end_time = end_time;
  return normalized;
}

async function upsertSleepStageEventWithClient(
  client: TransactionClient,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sleepStageEventData: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any = null
) {
  const normalized = normalizeSleepStageEventData(sleepStageEventData, userId);
  const { id, stage_type, start_time, end_time, duration_in_seconds } =
    normalized;
  let sleepStageEventId;
  const isUUID =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
      id
    );
  const upsertByNaturalKey = `
    INSERT INTO sleep_entry_stages
      (entry_id, user_id, stage_type, start_time, end_time, duration_in_seconds, created_by_user_id, updated_by_user_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
    ON CONFLICT (entry_id, start_time, end_time) DO UPDATE SET
      stage_type = EXCLUDED.stage_type,
      duration_in_seconds = EXCLUDED.duration_in_seconds,
      updated_by_user_id = EXCLUDED.updated_by_user_id,
      updated_at = CASE WHEN
        ROW(sleep_entry_stages.stage_type, sleep_entry_stages.duration_in_seconds)
          IS DISTINCT FROM ROW(EXCLUDED.stage_type, EXCLUDED.duration_in_seconds)
        THEN CURRENT_TIMESTAMP ELSE sleep_entry_stages.updated_at END
    RETURNING id;
  `;
  if (id && isUUID) {
    const updateQuery = `
      UPDATE sleep_entry_stages
      SET stage_type = $4,
          start_time = $5,
          end_time = $6,
          duration_in_seconds = $7,
          updated_by_user_id = $8,
          updated_at = CASE WHEN
            ROW(stage_type, start_time, end_time, duration_in_seconds)
              IS DISTINCT FROM ROW($4::varchar, $5, $6, $7)
            THEN CURRENT_TIMESTAMP ELSE updated_at END
      WHERE id = $1 AND entry_id = $2 AND user_id = $3
      RETURNING id;
    `;
    const updateResult = await client.query(updateQuery, [
      id,
      entryId,
      userId,
      stage_type,
      start_time,
      end_time,
      duration_in_seconds,
      actingUserId,
    ]);
    if (updateResult.rows.length > 0) {
      sleepStageEventId = updateResult.rows[0].id;
      log(
        'info',
        `Updated sleep stage event ${sleepStageEventId} for entry ${entryId}.`
      );
    } else {
      const insertResult = await client.query(upsertByNaturalKey, [
        entryId,
        userId,
        stage_type,
        start_time,
        end_time,
        duration_in_seconds,
        actingUserId,
      ]);
      sleepStageEventId = insertResult.rows[0].id;
      log(
        'info',
        `Upserted sleep stage event ${sleepStageEventId} for entry ${entryId} (id ${id} not found).`
      );
    }
  } else {
    const insertResult = await client.query(upsertByNaturalKey, [
      entryId,
      userId,
      stage_type,
      start_time,
      end_time,
      duration_in_seconds,
      actingUserId,
    ]);
    sleepStageEventId = insertResult.rows[0].id;
    const reason =
      id === undefined ? 'no ID provided' : `ignoring invalid ID: ${id}`;
    log(
      'info',
      `Upserted sleep stage event ${sleepStageEventId} for entry ${entryId} (${reason}).`
    );
  }
  const { id: _originalId, ...restOfData } = normalized;
  return { id: sleepStageEventId, ...restOfData };
}

/** Check the persisted budget under the same parent lock as the write. */
async function assertStoredSleepStageBudget(
  client: TransactionClient,
  userId: string,
  entryId: string
): Promise<void> {
  const { rows } = await client.query(
    `SELECT 1
     FROM sleep_entry_stages
     WHERE entry_id = $1 AND user_id = $2
     LIMIT 1 OFFSET $3`,
    [entryId, userId, MAX_SLEEP_STAGES_PER_ENTRY]
  );
  if (rows.length) assertSleepStageCount(MAX_SLEEP_STAGES_PER_ENTRY + 1);
}

async function upsertSleepStageEvent(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sleepStageEventData: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any = null
) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const result = await upsertSleepStageEventWithClient(
      client,
      userId,
      entryId,
      sleepStageEventData,
      actingUserId
    );
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      `Error upserting sleep stage event for entry ${entryId}: `,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}

async function deleteSupersededSleepStagesWithClient(
  client: TransactionClient,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  windowStart: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  windowEnd: any,
  keptStages: Array<{
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    start_time: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    end_time: any;
  }>
) {
  const keptStarts = keptStages.map((s) =>
    s.start_time instanceof Date
      ? s.start_time.toISOString()
      : new Date(s.start_time).toISOString()
  );
  const keptEnds = keptStages.map((s) =>
    s.end_time instanceof Date
      ? s.end_time.toISOString()
      : new Date(s.end_time).toISOString()
  );
  const keptKeys = new Set(
    keptStarts.map((start, index) => `${start}|${keptEnds[index]}`)
  );
  const crossing = await client.query<{
    id: string;
    stage_type: string;
    start_time: Date | string;
    end_time: Date | string;
  }>(
    `SELECT id, stage_type, start_time, end_time
     FROM sleep_entry_stages
     WHERE entry_id = $1
       AND user_id = $2
       AND start_time < $4
       AND end_time > $3`,
    [entryId, userId, windowStart, windowEnd]
  );
  let trimmedStage = false;
  for (const row of crossing.rows) {
    const rowStart =
      row.start_time instanceof Date
        ? row.start_time.toISOString()
        : new Date(row.start_time).toISOString();
    const rowEnd =
      row.end_time instanceof Date
        ? row.end_time.toISOString()
        : new Date(row.end_time).toISOString();
    if (keptKeys.has(`${rowStart}|${rowEnd}`)) continue;
    const remainders = scoredStageRemaindersOutsideWindow(
      row,
      new Date(windowStart),
      new Date(windowEnd)
    );
    if (!remainders || remainders.length === 0) continue;
    // Delete first. Updating the crossing row onto a remainder can land on a
    // stage that already has that (entry_id, start_time, end_time). Leave that
    // existing row alone: it sits outside the window and the incoming upsert
    // is what replaces an exact interval.
    await client.query(
      `DELETE FROM sleep_entry_stages
       WHERE id = $1 AND entry_id = $2 AND user_id = $3`,
      [row.id, entryId, userId]
    );
    trimmedStage = true;
    for (const remainder of remainders) {
      await client.query(
        `INSERT INTO sleep_entry_stages
           (entry_id, user_id, stage_type, start_time, end_time, duration_in_seconds)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (entry_id, start_time, end_time) DO NOTHING`,
        [
          entryId,
          userId,
          row.stage_type,
          remainder.start_time,
          remainder.end_time,
          remainder.duration_in_seconds,
        ]
      );
    }
  }
  const result = await client.query(
    `DELETE FROM sleep_entry_stages s
     WHERE s.entry_id = $1
       AND s.user_id = $2
       AND s.start_time >= $3
       AND s.end_time   <= $4
       AND NOT EXISTS (
         SELECT 1 FROM unnest($5::timestamptz[], $6::timestamptz[]) AS kept(st, et)
         WHERE kept.st = s.start_time AND kept.et = s.end_time
       )
     RETURNING id`,
    [entryId, userId, windowStart, windowEnd, keptStarts, keptEnds]
  );
  if (result.rows.length > 0) {
    log(
      'info',
      `Deleted ${result.rows.length} superseded sleep stage events for entry ${entryId} (re-sync refined boundaries).`
    );
  }
  if (trimmedStage || result.rows.length > 0) {
    // A deleted stage no longer contributes to the latest stage timestamp.
    // Record the change even when it leaves the aggregate sleep totals intact.
    await client.query(
      'UPDATE sleep_entries SET updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND user_id = $2',
      [entryId, userId]
    );
  }
  return { deleted: result.rows.length };
}

async function mergeSleepStageEvents(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sleepStageEvents: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any = null,
  client?: TransactionClient
) {
  // Guard at the module boundary: an empty payload window would collapse to
  // Math.min(...[]) = Infinity → Invalid Date → confusing SQL failure.
  if (!Array.isArray(sleepStageEvents) || sleepStageEvents.length === 0) {
    return [];
  }
  assertSleepStageCount(sleepStageEvents.length);
  const merge = async (client: TransactionClient) => {
    // Serialize stage changes in parent-first order, just like edits and deletion.
    await client.query(
      'SELECT id FROM sleep_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
      [entryId, userId]
    );
    // Legacy oversized entries can be replaced explicitly without scanning
    // them as part of a detailed merge.
    await assertStoredSleepStageBudget(client, userId, entryId);
    const normalizedEvents = sleepStageEvents.map((event) =>
      normalizeSleepStageEventData(event, userId)
    );
    const mergeWindow = sleepStageMergeWindow(normalizedEvents);
    if (mergeWindow) {
      await deleteSupersededSleepStagesWithClient(
        client,
        userId,
        entryId,
        mergeWindow.start,
        mergeWindow.end,
        normalizedEvents
      );
    }
    const results = [];
    for (const stageEvent of normalizedEvents) {
      results.push(
        await upsertSleepStageEventWithClient(
          client,
          userId,
          entryId,
          stageEvent,
          actingUserId
        )
      );
    }
    // Count after reconciliation so retries, corrections and window trimming
    // are limited by the actual surviving rows, not their incoming count.
    await assertStoredSleepStageBudget(client, userId, entryId);
    return results;
  };
  return client
    ? merge(client)
    : withTransaction({ targetUserId: userId }, merge);
}

/**
 * Deletes the stages a new session's entry now holds from the other entries of
 * that night and source. Before #3240 a nap was merged into the night's entry,
 * so its stages sit there too; the next sync of that night gives the nap its own
 * entry and this takes them out of the night. Returns the entries that lost
 * stages so their aggregates can be recomputed.
 */
async function removeSessionStagesFromSiblingEntries(
  userId: string,
  entryId: string,
  entryDate: string,
  source: string,
  windowStart: Date | string,
  windowEnd: Date | string,
  client: TransactionClient
): Promise<string[]> {
  const result = await client.query<{ entry_id: string }>(
    `DELETE FROM sleep_entry_stages stage
       USING (
         SELECT id FROM sleep_entries
         WHERE user_id = $1 AND entry_date = $2 AND source = $3 AND id <> $4
         ORDER BY id FOR UPDATE
       ) sibling
       WHERE stage.entry_id = sibling.id
         AND stage.start_time >= $5::timestamptz
         AND stage.end_time <= $6::timestamptz
       RETURNING stage.entry_id`,
    [userId, entryDate, source, entryId, windowStart, windowEnd]
  );
  return [...new Set(result.rows.map((row) => row.entry_id))];
}

async function getSleepStageEventsByEntryId(
  userId: string,
  entryId: string,
  client: TransactionClient
) {
  const result = await client.query<SleepStageEventInput>(
    `SELECT id, stage_type, start_time, end_time, duration_in_seconds
       FROM sleep_entry_stages
       WHERE entry_id = $1 AND user_id = $2
       ORDER BY start_time ASC
       LIMIT $3`,
    [entryId, userId, MAX_SLEEP_STAGES_PER_ENTRY + 1]
  );
  // Do not calculate totals from a truncated legacy entry.
  assertSleepStageCount(result.rows.length);
  return result.rows;
}

async function updateSleepEntryAggregates(
  userId: string,
  entryId: string,
  actingUserId: string,
  aggregates: SleepAggregatesInput,
  client: TransactionClient
) {
  const result = await client.query(
    `UPDATE sleep_entries
       SET bedtime = $3,
           wake_time = $4,
           duration_in_seconds = $5,
           time_asleep_in_seconds = $6,
           deep_sleep_seconds = $7,
           light_sleep_seconds = $8,
           rem_sleep_seconds = $9,
           awake_sleep_seconds = $10,
           updated_by_user_id = $11,
           updated_at = CASE WHEN
             ROW(bedtime, wake_time, duration_in_seconds, time_asleep_in_seconds,
                 deep_sleep_seconds, light_sleep_seconds, rem_sleep_seconds, awake_sleep_seconds)
               IS DISTINCT FROM ROW($3, $4, $5, $6, $7, $8, $9, $10)
             THEN CURRENT_TIMESTAMP ELSE updated_at END
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
    [
      entryId,
      userId,
      aggregates.bedtime,
      aggregates.wake_time,
      aggregates.duration_in_seconds,
      aggregates.time_asleep_in_seconds,
      aggregates.deep_sleep_seconds,
      aggregates.light_sleep_seconds,
      aggregates.rem_sleep_seconds,
      aggregates.awake_sleep_seconds,
      actingUserId,
    ]
  );
  if (result.rows.length === 0) {
    throw new Error(
      `Sleep entry ${entryId} not found for user ${userId} during aggregate update.`
    );
  }
  return { id: result.rows[0].id, ...aggregates };
}

async function getSleepEntriesByUserIdAndDateRange(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any
) {
  const client = await getClient(userId);
  try {
    const query = `
        SELECT
        se.id,
            se.user_id,
            se.entry_date,
            se.bedtime,
            se.wake_time,
            se.duration_in_seconds,
            se.time_asleep_in_seconds,
            se.sleep_score,
            se.sparky_sleep_score,
            se.source,
            se.deep_sleep_seconds,
            se.light_sleep_seconds,
            se.rem_sleep_seconds,
            se.awake_sleep_seconds,
            se.average_spo2_value,
            se.lowest_spo2_value,
            se.highest_spo2_value,
            se.average_respiration_value,
            se.lowest_respiration_value,
            se.highest_respiration_value,
            se.awake_count,
            se.avg_sleep_stress,
            se.restless_moments_count,
            se.avg_overnight_hrv,
            se.body_battery_change,
            se.resting_heart_rate,
            se.record_timezone,
            se.record_utc_offset_minutes,
            se.created_at,
            se.updated_at,
            jsonb_path_query_array(
                se.overnight_series,
                '$.restless[*] ? (exists(@.end))'
            ) AS restless_segments,
            COALESCE(
                json_agg(sse.* ORDER BY sse.start_time) FILTER (WHERE sse.id IS NOT NULL),
                '[]'::json
            ) AS stage_events
            FROM sleep_entries se
            LEFT JOIN sleep_entry_stages sse ON se.id = sse.entry_id
            WHERE se.user_id = $1 AND se.entry_date BETWEEN $2 AND $3
            GROUP BY se.id
            ORDER BY se.entry_date DESC;
        `;
    const result = await client.query(query, [userId, startDate, endDate]);
    return result.rows;
  } catch (error) {
    log(
      'error',
      `Error fetching sleep entries for user ${userId} from ${startDate} to ${endDate}: `,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}

async function updateSleepEntryUnscored(
  userId: string,
  entryId: string,
  actingUserId: string,
  updateData: Record<string, unknown> & {
    stage_events?: Array<{
      stage_type: unknown;
      start_time: unknown;
      end_time: unknown;
      duration_in_seconds?: unknown;
    }>;
  }
) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const {
      entry_date,
      bedtime,
      wake_time,
      duration_in_seconds,
      time_asleep_in_seconds,
      sleep_score,
      source,
      deep_sleep_seconds,
      light_sleep_seconds,
      rem_sleep_seconds,
      awake_sleep_seconds,
      average_spo2_value,
      lowest_spo2_value,
      highest_spo2_value,
      average_respiration_value,
      lowest_respiration_value,
      highest_respiration_value,
      awake_count,
      avg_sleep_stress,
      restless_moments_count,
      avg_overnight_hrv,
      body_battery_change,
      resting_heart_rate,
      record_timezone,
      record_utc_offset_minutes,
      stage_events, // Extract stage_events
    } = updateData;
    const updateFields = [];
    const updateValues = [];
    let paramIndex = 1;
    if (entry_date !== undefined) {
      updateFields.push(`entry_date = $${paramIndex++} `);
      updateValues.push(entry_date);
    }
    if (bedtime !== undefined) {
      updateFields.push(`bedtime = $${paramIndex++} `);
      updateValues.push(bedtime);
    }
    if (wake_time !== undefined) {
      updateFields.push(`wake_time = $${paramIndex++} `);
      updateValues.push(wake_time);
    }
    if (duration_in_seconds !== undefined) {
      updateFields.push(`duration_in_seconds = $${paramIndex++} `);
      updateValues.push(duration_in_seconds);
    }
    if (time_asleep_in_seconds !== undefined) {
      updateFields.push(`time_asleep_in_seconds = $${paramIndex++} `);
      updateValues.push(time_asleep_in_seconds);
    }
    if (sleep_score !== undefined) {
      updateFields.push(`sleep_score = $${paramIndex++} `);
      updateValues.push(sleep_score);
    }
    if (source !== undefined) {
      updateFields.push(`source = $${paramIndex++} `);
      updateValues.push(source);
    }
    if (deep_sleep_seconds !== undefined) {
      updateFields.push(`deep_sleep_seconds = $${paramIndex++} `);
      updateValues.push(deep_sleep_seconds);
    }
    if (light_sleep_seconds !== undefined) {
      updateFields.push(`light_sleep_seconds = $${paramIndex++} `);
      updateValues.push(light_sleep_seconds);
    }
    if (rem_sleep_seconds !== undefined) {
      updateFields.push(`rem_sleep_seconds = $${paramIndex++} `);
      updateValues.push(rem_sleep_seconds);
    }
    if (awake_sleep_seconds !== undefined) {
      updateFields.push(`awake_sleep_seconds = $${paramIndex++} `);
      updateValues.push(awake_sleep_seconds);
    }
    if (average_spo2_value !== undefined) {
      updateFields.push(`average_spo2_value = $${paramIndex++} `);
      updateValues.push(average_spo2_value);
    }
    if (lowest_spo2_value !== undefined) {
      updateFields.push(`lowest_spo2_value = $${paramIndex++} `);
      updateValues.push(lowest_spo2_value);
    }
    if (highest_spo2_value !== undefined) {
      updateFields.push(`highest_spo2_value = $${paramIndex++} `);
      updateValues.push(highest_spo2_value);
    }
    if (average_respiration_value !== undefined) {
      updateFields.push(`average_respiration_value = $${paramIndex++} `);
      updateValues.push(average_respiration_value);
    }
    if (lowest_respiration_value !== undefined) {
      updateFields.push(`lowest_respiration_value = $${paramIndex++} `);
      updateValues.push(lowest_respiration_value);
    }
    if (highest_respiration_value !== undefined) {
      updateFields.push(`highest_respiration_value = $${paramIndex++} `);
      updateValues.push(highest_respiration_value);
    }
    if (awake_count !== undefined) {
      updateFields.push(`awake_count = $${paramIndex++} `);
      updateValues.push(awake_count);
    }
    if (avg_sleep_stress !== undefined) {
      updateFields.push(`avg_sleep_stress = $${paramIndex++} `);
      updateValues.push(avg_sleep_stress);
    }
    if (restless_moments_count !== undefined) {
      updateFields.push(`restless_moments_count = $${paramIndex++} `);
      updateValues.push(restless_moments_count);
    }
    if (avg_overnight_hrv !== undefined) {
      updateFields.push(`avg_overnight_hrv = $${paramIndex++} `);
      updateValues.push(avg_overnight_hrv);
    }
    if (body_battery_change !== undefined) {
      updateFields.push(`body_battery_change = $${paramIndex++} `);
      updateValues.push(body_battery_change);
    }
    if (resting_heart_rate !== undefined) {
      updateFields.push(`resting_heart_rate = $${paramIndex++} `);
      updateValues.push(resting_heart_rate);
    }
    if (record_timezone !== undefined) {
      updateFields.push(`record_timezone = $${paramIndex++} `);
      updateValues.push(record_timezone);
    }
    if (record_utc_offset_minutes !== undefined) {
      updateFields.push(`record_utc_offset_minutes = $${paramIndex++} `);
      updateValues.push(record_utc_offset_minutes);
    }
    // Add updated_by_user_id
    updateFields.push(`updated_by_user_id = $${paramIndex++}`);
    updateValues.push(actingUserId);
    updateFields.push('updated_at = CURRENT_TIMESTAMP');
    if (
      updateFields.length === 1 &&
      updateFields[0].includes('updated_at') &&
      !stage_events
    ) {
      // Only updated_at, no other fields to update
      await client.query('COMMIT');
      return {
        id: entryId,
        message: 'No specific fields to update for sleep entry.',
      };
    }
    if (updateFields.length > 0) {
      const updateQuery = `
                UPDATE sleep_entries
                SET ${updateFields.join(', ')}
                WHERE id = $${paramIndex++} AND user_id = $${paramIndex++}
                RETURNING id;
        `;
      updateValues.push(entryId, userId);
      const result = await client.query(updateQuery, updateValues);
      if (result.rows.length === 0) {
        throw new Error(
          `Sleep entry with ID ${entryId} not found for user ${userId}.`
        );
      }
    }
    // Handle stage_events if provided
    assertSleepStageCount(stage_events?.length ?? 0);
    if (stage_events && stage_events.length > 0) {
      // Delete existing stage events for this entry
      await client.query(
        'DELETE FROM sleep_entry_stages WHERE entry_id = $1 AND user_id = $2',
        [entryId, userId]
      );
      for (const event of stage_events) {
        await upsertSleepStageEventWithClient(
          client,
          userId,
          entryId,
          event,
          actingUserId
        );
      }
      log('info', `Updated sleep stage events for entry ${entryId}.`);
    } else if (stage_events && stage_events.length === 0) {
      // If an empty array is sent, it means all stage events should be deleted
      await client.query(
        'DELETE FROM sleep_entry_stages WHERE entry_id = $1 AND user_id = $2',
        [entryId, userId]
      );
      log(
        'info',
        `Deleted all sleep stage events for entry ${entryId} as an empty array was provided.`
      );
    }
    await client.query('COMMIT');
    const { stage_events: _stageEvents, ...updatedEntry } = updateData;
    return { id: entryId, ...updatedEntry };
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      `Error updating sleep entry ${entryId} for user ${userId}: `,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
async function deleteSleepStageEventsByEntryId(
  userId: string,
  entryId: string
) {
  const message = `Deleted all sleep stage events for entry ${entryId} for user ${userId}.`;
  try {
    await withTransaction({ targetUserId: userId }, async (client) => {
      // Match the parent-first lock order used when changing sleep stages.
      await client.query(
        'SELECT id FROM sleep_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
        [entryId, userId]
      );
      const { rowCount } = await client.query(
        'DELETE FROM sleep_entry_stages WHERE entry_id = $1 AND user_id = $2',
        [entryId, userId]
      );
      if (rowCount) {
        await client.query(
          'UPDATE sleep_entries SET updated_at = statement_timestamp() WHERE id = $1 AND user_id = $2',
          [entryId, userId]
        );
      }
    });
    log('info', message);
    return { message };
  } catch (error) {
    log(
      'error',
      `Error deleting sleep stage events for entry ${entryId} for user ${userId}: `,
      error
    );
    throw error;
  }
}
async function deleteSleepEntriesByEntrySourceAndDate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entrySource: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any
) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const query = `
            DELETE FROM sleep_entries
            WHERE user_id = $1 AND source = $2 AND entry_date BETWEEN $3 AND $4
            RETURNING id;
        `;
    log(
      'debug',
      `[sleepRepository.deleteSleepEntriesByEntrySourceAndDate] Deletion query: ${query} `
    );
    log(
      'debug',
      `[sleepRepository.deleteSleepEntriesByEntrySourceAndDate] Deletion parameters: userId = ${userId}, entrySource = ${entrySource}, startDate = ${startDate}, endDate = ${endDate} `
    );
    const result = await client.query(query, [
      userId,
      entrySource,
      startDate,
      endDate,
    ]);
    await client.query('COMMIT');
    log(
      'info',
      `Deleted ${result.rows.length} sleep entries for user ${userId} from source ${entrySource} between ${startDate} and ${endDate}.`
    );
    return { message: `Deleted ${result.rows.length} sleep entries.` };
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      `Error deleting sleep entries for user ${userId} from source ${entrySource} between ${startDate} and ${endDate}: `,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
async function getSleepEntriesWithAllDetailsByUserIdAndDateRange(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    const query = `
        SELECT
        se.id,
            se.user_id,
            se.entry_date,
            se.bedtime,
            se.wake_time,
            se.duration_in_seconds,
            se.time_asleep_in_seconds,
            se.sleep_score,
            se.sparky_sleep_score,
            se.source,
            se.deep_sleep_seconds,
            se.light_sleep_seconds,
            se.rem_sleep_seconds,
            se.awake_sleep_seconds,
            se.average_spo2_value,
            se.lowest_spo2_value,
            se.highest_spo2_value,
            se.average_respiration_value,
            se.lowest_respiration_value,
            se.highest_respiration_value,
            se.awake_count,
            se.avg_sleep_stress,
            se.restless_moments_count,
            se.avg_overnight_hrv,
            se.body_battery_change,
            se.resting_heart_rate,
            se.record_timezone,
            se.record_utc_offset_minutes,
            se.created_at,
            se.updated_at,
            json_agg(
                CASE
                        WHEN sse.id IS NOT NULL THEN json_build_object(
                    'id', sse.id,
                    'entry_id', sse.entry_id,
                    'user_id', sse.user_id,
                    'stage_type', sse.stage_type,
                    'start_time', sse.start_time,
                    'end_time', sse.end_time,
                    'duration_in_seconds', sse.duration_in_seconds,
                    'created_at', sse.created_at,
                    'updated_at', sse.updated_at
                )
                        ELSE NULL
                    END
            ) FILTER(WHERE sse.id IS NOT NULL) AS stage_events
            FROM sleep_entries se
            LEFT JOIN sleep_entry_stages sse ON se.id = sse.entry_id
            WHERE se.user_id = $1 AND se.entry_date BETWEEN $2 AND $3
            GROUP BY se.id
            ORDER BY se.entry_date DESC;
        `;
    const result = await client.query(query, [userId, startDate, endDate]);
    return result.rows;
  } catch (error) {
    log(
      'error',
      `Error fetching sleep entries with all details for user ${userId} from ${startDate} to ${endDate}: `,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
async function deleteSleepEntry(userId: string, entryId: string) {
  try {
    await withTransaction({ targetUserId: userId }, async (client) => {
      await lockRecoveryV4Snapshots(client, userId);
      await assertRecoveryV4SnapshotPolicies(client);
      // The stage cascade and explicit snapshot cleanup share this transaction.
      await client.query("SET LOCAL sparky.explicit_sleep_deletion = 'on'");
      const result = await client.query(
        'DELETE FROM sleep_entries WHERE id = $1 AND user_id = $2 RETURNING id',
        [entryId, userId]
      );
      if (result.rows.length === 0) {
        throw new Error(
          `Sleep entry with ID ${entryId} not found for user ${userId}.`
        );
      }
    });
    log('info', `Deleted sleep entry ${entryId} for user ${userId}.`);
    return { message: `Sleep entry ${entryId} deleted successfully.` };
  } catch (error) {
    log(
      'error',
      `Error deleting sleep entry ${entryId} for user ${userId}: `,
      error
    );
    throw error;
  }
}
/**
 * Deletes a sleep entry only if it still holds no stages, atomically. Used by
 * the nap heal path: an entry whose every stage moved to a new session would
 * otherwise be left without a bedtime, which the session lookup treats as
 * matching any later write of that night.
 *
 * Locks the entry row with FOR UPDATE before checking. A stage insert takes
 * FOR KEY SHARE on the parent through the ON DELETE CASCADE foreign key, which
 * conflicts with FOR UPDATE, so a concurrent stage write for this entry waits
 * behind this check instead of landing after it and being lost to the cascade.
 * Returns true when the entry was deleted.
 */
async function deleteSleepEntryIfEmpty(
  userId: string,
  entryId: string,
  client: TransactionClient
): Promise<boolean> {
  const locked = await client.query(
    'SELECT id FROM sleep_entries WHERE id = $1 AND user_id = $2 FOR UPDATE',
    [entryId, userId]
  );
  if (locked.rows.length === 0) {
    return false;
  }
  const stages = await client.query(
    'SELECT 1 FROM sleep_entry_stages WHERE entry_id = $1 AND user_id = $2 LIMIT 1',
    [entryId, userId]
  );
  if (stages.rows.length > 0) {
    return false;
  }
  await client.query(
    'DELETE FROM sleep_entries WHERE id = $1 AND user_id = $2',
    [entryId, userId]
  );
  log('info', `Deleted emptied sleep entry ${entryId} for user ${userId}.`);
  return true;
}

async function updateSleepEntry(
  userId: string,
  entryId: string,
  actingUserId: string,
  updateData: Record<string, unknown> & {
    stage_events?: Array<{
      stage_type: unknown;
      start_time: unknown;
      end_time: unknown;
      duration_in_seconds?: unknown;
    }>;
  }
) {
  const result = await updateSleepEntryUnscored(
    userId,
    entryId,
    actingUserId,
    updateData
  );
  await rescoreSleepEntry(userId, entryId);
  return result;
}

export { upsertSleepEntry };
export { upsertSleepStageEvent };
export { mergeSleepStageEvents };
export { getSleepStageEventsByEntryId };
export { updateSleepEntryAggregates };
export { getSleepEntriesByUserIdAndDateRange };
export { updateSleepEntry };
export { deleteSleepStageEventsByEntryId };
export { deleteSleepEntry };
export { deleteSleepEntryIfEmpty };
export { getSleepEntriesWithAllDetailsByUserIdAndDateRange };
export { deleteSleepEntriesByEntrySourceAndDate };
export default {
  rescoreSleepEntry,
  findSameSessionEntry,
  upsertSleepEntry,
  upsertSleepStageEvent,
  mergeSleepStageEvents,
  removeSessionStagesFromSiblingEntries,
  getSleepStageEventsByEntryId,
  updateSleepEntryAggregates,
  getSleepEntriesByUserIdAndDateRange,
  updateSleepEntry,
  deleteSleepStageEventsByEntryId,
  deleteSleepEntry,
  deleteSleepEntryIfEmpty,
  getSleepEntriesWithAllDetailsByUserIdAndDateRange,
  deleteSleepEntriesByEntrySourceAndDate,
};
