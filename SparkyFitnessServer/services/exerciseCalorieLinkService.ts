import { randomUUID } from 'crypto';
import type { PoolClient } from 'pg';
import {
  calorieLinkSideOf,
  distributeCountedCalories,
  isAppLoggedWorkoutSource,
  isCalorieLinkWorkoutSource,
  localDateTimeToUtc,
  matchCalorieLink,
  resolveLinkedCalories,
} from '@workspace/shared';
import type {
  CalorieLinkCandidate,
  CalorieLinkRole,
  SetCalorieLinkResponse,
  CalorieLinkResolution,
  CalorieLinkSuggestionsResponse,
  LinkWindow,
  SetCalorieLinkRequest,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

/**
 * Links a workout logged in SparkyFitness or imported from Hevy to a session synced from a
 * watch or health platform, so its calories count once (#2353).
 *
 * Nothing is ever deleted or re-estimated: each side keeps `calories_burned`,
 * and the link only writes `calories_applied` (what the balance counts) plus a
 * shared `calorie_link_id`. Only synced entries with a `source_id` can be
 * linked: a provider sync updates those in place and keeps the link, while an
 * entry without one is deleted and recreated by the next sync.
 */

export class CalorieLinkError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'CalorieLinkError';
    this.status = status;
  }
}

interface LinkEntryRow {
  id: string;
  entry_date: string;
  entry_time: string | null;
  record_timezone: string | null;
  duration_minutes: number;
  elapsed_time_seconds: number | null;
  calories_burned: number;
  calories_applied: number | null;
  calorie_link_id: string | null;
  calorie_link_resolution: CalorieLinkResolution | null;
  calorie_link_role: CalorieLinkRole | null;
  source: string | null;
  source_id: string | null;
  exercise_preset_entry_id: string | null;
  exercise_name: string | null;
}

/** A synced entry, with the session it belongs to when it is part of one. */
interface SyncedEntryRow extends LinkEntryRow {
  source_id: string | null;
  exercise_preset_entry_id: string | null;
  preset_name?: string | null;
}

const SYNCED_EXTRA_COLUMNS = `,
  source_id,
  exercise_preset_entry_id`;

const ENTRY_COLUMNS = `
  id,
  to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
  entry_time::text AS entry_time,
  record_timezone,
  duration_minutes::float8 AS duration_minutes,
  elapsed_time_seconds::float8 AS elapsed_time_seconds,
  calories_burned::float8 AS calories_burned,
  calories_applied::float8 AS calories_applied,
  calorie_link_id,
  calorie_link_resolution,
  calorie_link_role,
  source,
  exercise_name`;

/** The anchor entry plus, for a strength session, the rest of its preset entry. */
async function loadWorkoutEntries(
  client: PoolClient,
  userId: string,
  entryId: string,
  lock: boolean
): Promise<LinkEntryRow[]> {
  const result = await client.query<LinkEntryRow>(
    `SELECT ${ENTRY_COLUMNS}${SYNCED_EXTRA_COLUMNS}
     FROM exercise_entries
     WHERE user_id = $2
       AND (id = $1
         OR (exercise_preset_entry_id IS NOT NULL
           AND exercise_preset_entry_id = (
             SELECT exercise_preset_entry_id FROM exercise_entries
             WHERE id = $1 AND user_id = $2)))
     ORDER BY sort_order ASC NULLS LAST, created_at ASC
     ${lock ? 'FOR UPDATE' : ''}`,
    [entryId, userId]
  );
  if (result.rows.length === 0) {
    throw new CalorieLinkError('Exercise entry not found.', 404);
  }
  if (
    result.rows.some(
      (row) =>
        !isCalorieLinkWorkoutSource(row.source) ||
        (!isAppLoggedWorkoutSource(row.source) && !row.source_id)
    )
  ) {
    // Not a logged workout: a single synced entry can still be linked to a
    // synced entry from another source (the same run from two apps).
    const only = result.rows.length === 1 ? result.rows[0] : undefined;
    if (
      !only ||
      isCalorieLinkWorkoutSource(only.source) ||
      !only.source ||
      !only.source_id ||
      only.exercise_preset_entry_id ||
      only.exercise_name === 'Active Calories'
    ) {
      throw new CalorieLinkError(
        'Only a single workout logged in SparkyFitness, imported from Hevy or synced from a device can be linked.',
        400
      );
    }
    if (only.calorie_link_id) {
      const partners = await client.query<{ source: string | null }>(
        `SELECT source FROM exercise_entries
         WHERE user_id = $1 AND calorie_link_id = $2::uuid AND id <> $3::uuid`,
        [userId, only.calorie_link_id, only.id]
      );
      if (partners.rows.some((row) => isCalorieLinkWorkoutSource(row.source))) {
        throw new CalorieLinkError(
          'This workout is linked from a workout logged in SparkyFitness. Change or remove the link there.',
          409
        );
      }
    }
  }
  return result.rows;
}

/** An anchor that is itself a synced workout, not one logged here or from Hevy. */
function isSyncedAnchor(rows: readonly LinkEntryRow[]): boolean {
  return !isCalorieLinkWorkoutSource(rows[0]?.source);
}

/** The other entries of a link, seen from the anchor's side of it. */
function mirrorResolution(
  resolution: CalorieLinkResolution,
  anchorRole: CalorieLinkRole | null
): CalorieLinkResolution {
  if (anchorRole !== 'secondary') return resolution;
  if (resolution === 'sparkyfitness') return 'synced';
  if (resolution === 'synced') return 'sparkyfitness';
  return resolution;
}

function windowOf(
  row: Pick<
    LinkEntryRow,
    | 'entry_date'
    | 'entry_time'
    | 'record_timezone'
    | 'duration_minutes'
    | 'elapsed_time_seconds'
  >,
  fallbackTz: string,
  durationMinutes?: number
): LinkWindow | null {
  if (!row.entry_time) return null;
  const startMs = localDateTimeToUtc(
    `${row.entry_date}T${row.entry_time.slice(0, 5)}`,
    row.record_timezone || fallbackTz
  ).getTime();
  if (!Number.isFinite(startMs)) return null;
  const seconds =
    durationMinutes !== undefined
      ? durationMinutes * 60
      : (row.elapsed_time_seconds ?? row.duration_minutes * 60);
  return { startMs, endMs: startMs + Math.max(0, seconds) * 1000 };
}

function earliestWindow(
  rows: readonly LinkEntryRow[],
  fallbackTz: string
): LinkWindow | null {
  const timed = rows.filter((row) => row.entry_time);
  if (timed.length === 0) return null;
  const earliest = [...timed].sort((a, b) =>
    (a.entry_time ?? '').localeCompare(b.entry_time ?? '')
  )[0];
  if (!earliest) return null;
  const total = rows.reduce((sum, row) => sum + row.duration_minutes, 0);
  return windowOf(earliest, fallbackTz, total);
}

const MATCH_RANK = { sets_within: 0, overlap: 1 } as const;

async function getCalorieLinkSuggestions(
  userId: string,
  actingUserId: string,
  entryId: string
): Promise<CalorieLinkSuggestionsResponse> {
  const tz = await loadUserTimezone(userId);
  const client = await getClient(userId, actingUserId);
  try {
    // One snapshot for every read below, so a link another request changes
    // meanwhile cannot leave the anchor, the link and the candidates apart.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const workout = await loadWorkoutEntries(client, userId, entryId, false);
    const first = workout[0]!;
    const anchorSynced = isSyncedAnchor(workout);
    const workoutIds = workout.map((row) => row.id);
    const linkId = workout.find((row) => row.calorie_link_id)?.calorie_link_id;

    const setTimes = await client.query(
      `SELECT completed_at FROM exercise_entry_sets
       WHERE exercise_entry_id = ANY($1::uuid[]) AND completed_at IS NOT NULL`,
      [workoutIds]
    );
    const manual = {
      setTimesMs: (setTimes.rows as { completed_at: Date }[]).map((row) =>
        new Date(row.completed_at).getTime()
      ),
      window: earliestWindow(workout, tz),
    };

    const candidateRows: { rows: SyncedEntryRow[] } = await client.query(
      `SELECT ${ENTRY_COLUMNS}${SYNCED_EXTRA_COLUMNS},
              (SELECT p.name FROM exercise_preset_entries p
               WHERE p.id = exercise_entries.exercise_preset_entry_id) AS preset_name
       FROM exercise_entries
       WHERE user_id = $1
         AND NOT EXISTS (
           SELECT 1 FROM exercise_entries sibling
           WHERE sibling.user_id = $1
             AND sibling.exercise_preset_entry_id = exercise_entries.exercise_preset_entry_id
             AND sibling.calorie_link_id IS NOT NULL
             AND sibling.calorie_link_id IS DISTINCT FROM $4::uuid
         )
         AND entry_date = $2::date
         AND source IS NOT NULL AND lower(trim(source)) NOT IN ('manual', 'sparky')
         AND lower(trim(source)) <> 'hevy'
         AND source_id IS NOT NULL
         AND ($5::text IS NULL OR (
           lower(trim(source)) <> lower(trim($5::text))
           AND exercise_preset_entry_id IS NULL))
         AND exercise_name IS DISTINCT FROM 'Active Calories'
         AND id <> ALL($3::uuid[])
         AND (calorie_link_id IS NULL OR calorie_link_id = $4::uuid)
       ORDER BY entry_time ASC NULLS LAST, sort_order ASC NULLS LAST, created_at ASC`,
      [
        userId,
        first.entry_date,
        workoutIds,
        linkId ?? null,
        anchorSynced ? first.source : null,
      ]
    );

    // A synced strength session is several rows under one session id; offer it
    // once, standing for all of its rows. A lone entry stands for itself.
    const groups = new Map<string, SyncedEntryRow[]>();
    for (const row of candidateRows.rows) {
      const key = row.exercise_preset_entry_id ?? row.id;
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    }

    const candidates: CalorieLinkCandidate[] = [];
    const linkedGroups: SyncedEntryRow[][] = [];
    for (const rows of groups.values()) {
      const head = rows[0]!;
      const isSession = head.exercise_preset_entry_id !== null;
      const timed = rows.find((row) => row.entry_time) ?? head;
      const window = isSession ? earliestWindow(rows, tz) : windowOf(head, tz);
      if (linkId && rows.some((row) => row.calorie_link_id === linkId)) {
        linkedGroups.push(rows);
      }
      candidates.push({
        id: head.id,
        name: isSession
          ? (head.preset_name ?? head.exercise_name)
          : head.exercise_name,
        source: head.source ?? '',
        start_time: timed.entry_time ? timed.entry_time.slice(0, 5) : null,
        duration_minutes: rows.reduce(
          (sum, row) => sum + row.duration_minutes,
          0
        ),
        calories_burned: rows.reduce(
          (sum, row) => sum + row.calories_burned,
          0
        ),
        match: matchCalorieLink(manual, window),
      });
    }
    candidates.sort(
      (a, b) =>
        (a.match ? MATCH_RANK[a.match] : 2) -
        (b.match ? MATCH_RANK[b.match] : 2)
    );

    const linkedSynced = linkedGroups[0]?.[0];
    // A custom total is counted on the link's manual side. Seen from a synced
    // entry that opened the link as the secondary, that side is its partner,
    // so sum the link's own rows rather than only the opened entry.
    let customCalories = 0;
    // Another request may clear the link after the entries were read; then no
    // row carries it any more and the response must not report it.
    let linkCleared = false;
    if (linkId && workout.some((r) => r.calorie_link_resolution === 'custom')) {
      const linkRows: {
        rows: {
          source: string | null;
          calorie_link_role: string | null;
          calories_applied: number | null;
        }[];
      } = await client.query(
        `SELECT source, calorie_link_role,
                calories_applied::float8 AS calories_applied
         FROM exercise_entries
         WHERE user_id = $1 AND calorie_link_id = $2::uuid`,
        [userId, linkId]
      );
      linkCleared = linkRows.rows.length === 0;
      customCalories = linkRows.rows
        .filter((row) => calorieLinkSideOf(row) === 'manual')
        .reduce((sum, row) => sum + (row.calories_applied ?? 0), 0);
    }
    const linkInForce = !!linkId && !linkCleared;
    return {
      anchor_synced: anchorSynced,
      manual_total_calories: workout.reduce(
        (sum, row) => sum + row.calories_burned,
        0
      ),
      link: linkInForce
        ? {
            resolution: mirrorResolution(
              workout.find((row) => row.calorie_link_id)!
                .calorie_link_resolution!,
              workout.find((row) => row.calorie_link_id)!.calorie_link_role
            ),
            synced_entry_id: linkedSynced?.id ?? null,
            ...(workout.some((row) => row.calorie_link_resolution === 'custom')
              ? {
                  custom_calories: customCalories,
                }
              : {}),
          }
        : null,
      candidates,
    };
  } finally {
    let broken = false;
    try {
      await client.query('ROLLBACK');
    } catch {
      // Do not hand a connection that failed to roll back to the next caller.
      broken = true;
    }
    client.release(broken);
  }
}

async function clearLinkWithClient(
  client: PoolClient,
  userId: string,
  linkId: string
): Promise<void> {
  await client.query(
    `UPDATE exercise_entries
     SET calories_applied = NULL, calorie_link_id = NULL,
         calorie_link_resolution = NULL, calorie_link_role = NULL,
         updated_at = NOW()
     WHERE user_id = $1 AND calorie_link_id = $2::uuid`,
    [userId, linkId]
  );
}

interface LinkedCalorieRow {
  id: string;
  source: string | null;
  calories_burned: number;
  calories_applied: number | null;
  calorie_link_resolution: CalorieLinkResolution | null;
  calorie_link_role: CalorieLinkRole | null;
}

async function lockKeys(
  client: PoolClient,
  keys: readonly string[]
): Promise<void> {
  for (const key of keys) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
  }
}

/** The session row, before any of its exercises. Matches the grouped-edit order. */
async function lockPresetRows(
  client: PoolClient,
  userId: string,
  entryIds: readonly string[]
): Promise<void> {
  if (entryIds.length === 0) return;
  const presets = await client.query<{ id: string }>(
    `SELECT DISTINCT exercise_preset_entry_id AS id
     FROM exercise_entries
     WHERE user_id = $1
       AND id = ANY($2::uuid[])
       AND exercise_preset_entry_id IS NOT NULL
     ORDER BY 1`,
    [userId, entryIds]
  );
  for (const row of presets.rows) {
    await client.query(
      'SELECT id FROM exercise_preset_entries WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [row.id, userId]
    );
  }
}

/**
 * The anchor entries, every exercise in their session, and every row that
 * already shares their calorie link. Caller holds the session row and the
 * per-user allocation lock, so this set cannot change underneath the write.
 */
async function allocateEntryIds(
  client: PoolClient,
  userId: string,
  entryIds: readonly string[]
): Promise<string[]> {
  const found = await client.query<{ id: string }>(
    `SELECT id FROM exercise_entries
     WHERE user_id = $1
       AND (
         id = ANY($2::uuid[])
         OR (
           exercise_preset_entry_id IS NOT NULL
           AND exercise_preset_entry_id IN (
             SELECT exercise_preset_entry_id FROM exercise_entries
             WHERE user_id = $1 AND id = ANY($2::uuid[])
               AND exercise_preset_entry_id IS NOT NULL
           )
         )
         OR (
           calorie_link_id IS NOT NULL
           AND calorie_link_id IN (
             SELECT calorie_link_id FROM exercise_entries
             WHERE user_id = $1 AND id = ANY($2::uuid[])
               AND calorie_link_id IS NOT NULL
           )
         )
       )`,
    [userId, entryIds]
  );
  return [...new Set([...entryIds, ...found.rows.map((row) => row.id)])].sort();
}

/**
 * Serialize a link change with every other one for this user, then hold the
 * entries it will rewrite and the link they belong to. Order is the session
 * row, the per-user allocation lock, entry keys sorted, then link keys
 * smallest-first. Link ids are re-read after every wait so a relink cannot
 * be applied without the new lock. Callers must already be in a transaction.
 */
export async function lockCalorieLinkParticipantsWithClient(
  client: PoolClient,
  userId: string,
  entryIds: readonly string[]
): Promise<void> {
  const requested = [...new Set(entryIds)].filter((id) => Boolean(id));
  await lockPresetRows(client, userId, requested);
  await lockKeys(client, [`calorie-alloc:${userId}`]);
  const ids = await allocateEntryIds(client, userId, requested);
  await lockKeys(
    client,
    ids.map((id) => `exercise-entry:${id}`)
  );
  const held = new Set<string>();
  for (;;) {
    const peek = await client.query<{ calorie_link_id: string | null }>(
      `SELECT calorie_link_id FROM exercise_entries
       WHERE user_id = $1 AND id = ANY($2::uuid[])`,
      [userId, ids]
    );
    const pending = [
      ...new Set(
        peek.rows
          .map((row) => row.calorie_link_id)
          .filter((id): id is string => Boolean(id))
      ),
    ]
      .filter((id) => !held.has(id))
      .sort();
    const next = pending[0];
    if (!next) return;
    await lockKeys(client, [`calorie-link:${next}`]);
    held.add(next);
  }
}

/**
 * After an ordinary edit changes an estimate, rewrite `calories_applied` on
 * both sides from the stored resolution. The link stays authoritative: a
 * calories_applied sent with the edit is not kept.
 */
export async function reapplyCalorieLinkWithClient(
  client: PoolClient,
  userId: string,
  linkId: string,
  customCalories?: number
): Promise<void> {
  const result = await client.query<LinkedCalorieRow>(
    `SELECT id,
            source,
            calories_burned::float8 AS calories_burned,
            calories_applied::float8 AS calories_applied,
            calorie_link_resolution,
            calorie_link_role
     FROM exercise_entries
     WHERE user_id = $1 AND calorie_link_id = $2::uuid
     ORDER BY sort_order ASC NULLS LAST, created_at ASC
     FOR UPDATE`,
    [userId, linkId]
  );
  const rows = result.rows;
  const resolution = rows.find(
    (row) => row.calorie_link_resolution
  )?.calorie_link_resolution;
  if (!resolution) return;
  const manual = rows.filter((row) => calorieLinkSideOf(row) === 'manual');
  const synced = rows.filter((row) => calorieLinkSideOf(row) === 'synced');
  if (manual.length === 0 || synced.length === 0) return;

  const estimates = manual.map((row) => Number(row.calories_burned) || 0);
  const resolved = resolveLinkedCalories({
    manualTotal: estimates.reduce((sum, value) => sum + value, 0),
    syncedTotal: synced.reduce(
      (sum, row) => sum + (Number(row.calories_burned) || 0),
      0
    ),
    resolution,
    customCalories:
      customCalories ??
      manual.reduce((sum, row) => sum + (Number(row.calories_applied) || 0), 0),
  });
  const applied =
    resolved.manualCounted === null
      ? manual.map(() => null)
      : distributeCountedCalories(estimates, resolved.manualCounted);

  for (const [index, row] of manual.entries()) {
    await client.query(
      `UPDATE exercise_entries
       SET calories_applied = $3, updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [row.id, userId, applied[index] ?? null]
    );
  }
  for (const row of synced) {
    await client.query(
      `UPDATE exercise_entries
       SET calories_applied = $3, updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [row.id, userId, resolved.syncedCounted]
    );
  }
}

/**
 * Drop a link before one of its entries is deleted, so the survivor counts its
 * own estimate again. A no-op when the entry is not linked.
 */
export async function clearCalorieLinkOfEntryWithClient(
  client: PoolClient,
  userId: string,
  entryId: string
): Promise<void> {
  await client.query(
    `UPDATE exercise_entries
     SET calories_applied = NULL, calorie_link_id = NULL,
         calorie_link_resolution = NULL, calorie_link_role = NULL,
         updated_at = NOW()
     WHERE user_id = $1
       AND calorie_link_id = (
         SELECT calorie_link_id
         FROM exercise_entries
         WHERE id = $2 AND user_id = $1
       )
       AND calorie_link_id IS NOT NULL`,
    [userId, entryId]
  );
}

/** Same cleanup for every entry a bulk delete is about to remove. */
export async function clearCalorieLinksOfEntriesWithClient(
  client: PoolClient,
  userId: string,
  entryIds: readonly string[]
): Promise<void> {
  if (entryIds.length === 0) return;
  await client.query(
    `UPDATE exercise_entries
     SET calories_applied = NULL, calorie_link_id = NULL,
         calorie_link_resolution = NULL, calorie_link_role = NULL,
         updated_at = NOW()
     WHERE user_id = $1
       AND calorie_link_id IN (
         SELECT calorie_link_id FROM exercise_entries
         WHERE user_id = $1
           AND id = ANY($2::uuid[])
           AND calorie_link_id IS NOT NULL
       )`,
    [userId, entryIds]
  );
}

/**
 * Same cleanup for a whole logged session, whose child rows are removed by
 * cascade when the preset entry goes. Runs before that delete.
 */
export async function clearCalorieLinksForPresetEntryWithClient(
  client: PoolClient,
  userId: string,
  presetEntryId: string
): Promise<void> {
  await client.query(
    `UPDATE exercise_entries
     SET calories_applied = NULL, calorie_link_id = NULL,
         calorie_link_resolution = NULL, calorie_link_role = NULL,
         updated_at = NOW()
     WHERE user_id = $1
       AND calorie_link_id IN (
         SELECT calorie_link_id FROM exercise_entries
         WHERE user_id = $1
           AND exercise_preset_entry_id = $2
           AND calorie_link_id IS NOT NULL
       )`,
    [userId, presetEntryId]
  );
}

async function setCalorieLink(
  userId: string,
  actingUserId: string,
  entryId: string,
  body: SetCalorieLinkRequest
): Promise<SetCalorieLinkResponse> {
  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');
    await lockCalorieLinkParticipantsWithClient(client, userId, [
      entryId,
      body.synced_entry_id,
    ]);
    const workout = await loadWorkoutEntries(client, userId, entryId, true);
    const existingLinkId = workout.find(
      (row) => row.calorie_link_id
    )?.calorie_link_id;

    const syncedResult = await client.query(
      `SELECT ${ENTRY_COLUMNS}${SYNCED_EXTRA_COLUMNS}
       FROM exercise_entries
       WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [body.synced_entry_id, userId]
    );
    const picked = (syncedResult.rows as SyncedEntryRow[])[0];
    if (!picked) {
      throw new CalorieLinkError('Synced workout not found.', 404);
    }
    // The picked entry stands for its whole session when it has one.
    const syncedRows: SyncedEntryRow[] = picked.exercise_preset_entry_id
      ? ((
          await client.query(
            `SELECT ${ENTRY_COLUMNS}${SYNCED_EXTRA_COLUMNS}
             FROM exercise_entries
             WHERE user_id = $1 AND exercise_preset_entry_id = $2
             ORDER BY sort_order ASC NULLS LAST, created_at ASC
             FOR UPDATE`,
            [userId, picked.exercise_preset_entry_id]
          )
        ).rows as SyncedEntryRow[])
      : [picked];
    const workoutIds = new Set(workout.map((row) => row.id));
    const anchorSynced = isSyncedAnchor(workout);
    if (
      anchorSynced &&
      (picked.exercise_preset_entry_id ||
        (picked.source ?? '').trim().toLowerCase() ===
          (workout[0]!.source ?? '').trim().toLowerCase())
    ) {
      throw new CalorieLinkError(
        'A synced workout can only be linked to a single synced workout from another source.',
        400
      );
    }
    if (
      syncedRows.length === 0 ||
      syncedRows.some(
        (row) =>
          isAppLoggedWorkoutSource(row.source) ||
          !row.source ||
          !row.source_id ||
          workoutIds.has(row.id)
      )
    ) {
      throw new CalorieLinkError(
        'That entry is not a synced workout that can be linked.',
        400
      );
    }
    if (
      syncedRows.some(
        (row) => row.calorie_link_id && row.calorie_link_id !== existingLinkId
      )
    ) {
      throw new CalorieLinkError(
        'That synced workout is already linked to another workout.',
        409
      );
    }

    // Two synced runs are only suggested on the same day, so the write
    // enforces it for every caller (a link moves calories between days).
    if (
      anchorSynced &&
      syncedRows.some((row) => row.entry_date !== workout[0]!.entry_date)
    ) {
      throw new CalorieLinkError(
        'Both synced workouts must be on the same day.',
        400
      );
    }

    // Hevy stays on the workout side; a daily aggregate is not a session.
    if (
      syncedRows.some(
        (row) =>
          isCalorieLinkWorkoutSource(row.source) ||
          row.exercise_name === 'Active Calories'
      )
    ) {
      throw new CalorieLinkError(
        'That entry is not a synced workout that can be linked.',
        400
      );
    }

    if (existingLinkId)
      await clearLinkWithClient(client, userId, existingLinkId);

    const estimates = workout.map((row) => row.calories_burned);
    const resolved = resolveLinkedCalories({
      manualTotal: estimates.reduce((sum, value) => sum + value, 0),
      syncedTotal: syncedRows.reduce(
        (sum, row) => sum + row.calories_burned,
        0
      ),
      resolution: body.resolution,
      customCalories: body.custom_calories,
    });
    const applied =
      resolved.manualCounted === null
        ? workout.map(() => null)
        : distributeCountedCalories(estimates, resolved.manualCounted);

    const linkId = randomUUID();
    for (const [index, row] of workout.entries()) {
      await client.query(
        `UPDATE exercise_entries
         SET calories_applied = $3, calorie_link_id = $4::uuid,
             calorie_link_resolution = $5, calorie_link_role = $6,
             updated_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [
          row.id,
          userId,
          applied[index],
          linkId,
          body.resolution,
          anchorSynced ? 'primary' : null,
        ]
      );
    }
    for (const row of syncedRows) {
      await client.query(
        `UPDATE exercise_entries
         SET calories_applied = $3, calorie_link_id = $4::uuid,
             calorie_link_resolution = $5, calorie_link_role = $6,
             updated_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [
          row.id,
          userId,
          resolved.syncedCounted,
          linkId,
          body.resolution,
          anchorSynced ? 'secondary' : null,
        ]
      );
    }
    await client.query('COMMIT');
    return {
      applied: workout.map((row, index) => ({
        entry_id: row.id,
        calories_applied: applied[index] ?? null,
      })),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function clearCalorieLink(
  userId: string,
  actingUserId: string,
  entryId: string
): Promise<void> {
  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');
    await lockCalorieLinkParticipantsWithClient(client, userId, [entryId]);
    const workout = await loadWorkoutEntries(client, userId, entryId, true);
    const linkId = workout.find((row) => row.calorie_link_id)?.calorie_link_id;
    if (!linkId) {
      throw new CalorieLinkError('This workout is not linked.', 404);
    }
    await clearLinkWithClient(client, userId, linkId);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export { getCalorieLinkSuggestions, setCalorieLink, clearCalorieLink };
export default { getCalorieLinkSuggestions, setCalorieLink, clearCalorieLink };
