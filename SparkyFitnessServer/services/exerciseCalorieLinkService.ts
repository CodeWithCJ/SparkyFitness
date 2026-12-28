import { log } from '../config/logging.js';
import { randomUUID } from 'crypto';
import type { PoolClient } from 'pg';
import {
  calorieLinkSideOf,
  distributeCountedCalories,
  isCalorieLinkWorkoutSource,
  isLoggedWorkoutSource,
  defaultLinkSupplies,
  LINK_SUPPLY_GROUPS,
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
  LinkSideDetails,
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
  link_supplies: string[] | null;
  set_count: number;
  distance: number | null;
  steps: number | null;
  avg_heart_rate: number | null;
  has_route: boolean;
}

type LinkSupplies = NonNullable<
  NonNullable<CalorieLinkSuggestionsResponse['link']>['supplies']
>;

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
  link_supplies,
  source,
  exercise_name,
  (SELECT COUNT(*)::int FROM public.exercise_entry_sets s
    WHERE s.exercise_entry_id = exercise_entries.id
      AND (s.reps > 0 OR s.weight > 0 OR s.duration > 0)) AS set_count,
  distance::float8 AS distance,
  steps,
  avg_heart_rate,
  EXISTS (SELECT 1 FROM public.exercise_entry_gps_points g
    WHERE g.exercise_entry_id = exercise_entries.id) AS has_route`;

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
        row.exercise_name === 'Active Calories' ||
        (!isLoggedWorkoutSource(row.source) && (!row.source || !row.source_id))
    )
  ) {
    throw new CalorieLinkError(
      'Only a workout logged in SparkyFitness, imported from Hevy or synced from a device can be linked.',
      400
    );
  }
  const first = result.rows[0]!;
  if (!isLoggedWorkoutSource(first.source) && first.calorie_link_id) {
    const partners = await client.query<{ source: string | null }>(
      `SELECT source FROM exercise_entries
       WHERE user_id = $1 AND calorie_link_id = $2::uuid AND id <> ALL($3::uuid[])`,
      [userId, first.calorie_link_id, result.rows.map((row) => row.id)]
    );
    if (partners.rows.some((row) => isLoggedWorkoutSource(row.source))) {
      throw new CalorieLinkError(
        'This workout is linked from a workout logged in SparkyFitness. Change or remove the link there.',
        409
      );
    }
  }
  return result.rows;
}

/** An anchor that is itself a synced workout, not one logged here or from Hevy. */
function isSyncedAnchor(rows: readonly LinkEntryRow[]): boolean {
  return !isLoggedWorkoutSource(rows[0]?.source);
}

function detailsOf(rows: readonly LinkEntryRow[]): LinkSideDetails {
  const sum = (values: (number | null)[]) => {
    const known = values.filter(
      (value): value is number => typeof value === 'number'
    );
    return known.length === 0
      ? null
      : known.reduce((total, value) => total + Number(value), 0);
  };
  const rates = rows
    .map((row) => Number(row.avg_heart_rate) || 0)
    .filter((rate) => rate > 0);
  return {
    exercise_count: rows.length,
    set_count: sum(rows.map((row) => row.set_count)) ?? 0,
    duration_minutes: sum(rows.map((row) => row.duration_minutes)) ?? 0,
    distance: sum(rows.map((row) => row.distance)),
    steps: sum(rows.map((row) => row.steps)),
    avg_heart_rate:
      rates.length === 0
        ? null
        : Math.round(rates.reduce((a, b) => a + b, 0) / rates.length),
    has_route: rows.some((row) => row.has_route),
  };
}

/**
 * Two workouts of one source are only copies of one session when they have
 * different ids and their times overlap (two apps that both arrive as
 * "Health Connect"). Another source needs no such proof.
 */
function canPairSynced(
  anchor: readonly LinkEntryRow[],
  other: readonly LinkEntryRow[],
  fallbackTz: string
): boolean {
  const source = (row: LinkEntryRow) => (row.source ?? '').trim().toLowerCase();
  if (source(anchor[0]!) !== source(other[0]!)) return true;
  if (anchor.some((a) => other.some((b) => a.source_id === b.source_id))) {
    return false;
  }
  const first = earliestWindow(anchor, fallbackTz);
  const second = earliestWindow(other, fallbackTz);
  return (
    !!first &&
    !!second &&
    first.startMs < second.endMs &&
    second.startMs < first.endMs
  );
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

/**
 * Which side supplies each group of a stored link, seen from the anchor. A link
 * made before choices were stored reads as the merged workout does: exercises
 * from the logged side, the rest from the synced one.
 */
function suppliesSeenFrom(anchor: readonly LinkEntryRow[]): LinkSupplies {
  const stored: readonly string[] =
    anchor.find((row) => row.link_supplies)?.link_supplies ??
    (calorieLinkSideOf(anchor[0]!) === 'manual'
      ? ['exercises']
      : ['route', 'heart_rate']);
  return Object.fromEntries(
    LINK_SUPPLY_GROUPS.map((group) => [
      group,
      stored.includes(group) ? 'this' : 'other',
    ])
  ) as LinkSupplies;
}

/** The anchor is the logged side of the link. */
function defaultSuppliesOf(
  anchor: readonly LinkEntryRow[],
  other: readonly LinkEntryRow[]
): LinkSupplies {
  const choice = defaultLinkSupplies(detailsOf(anchor), detailsOf(other));
  return Object.fromEntries(
    LINK_SUPPLY_GROUPS.map((group) => [
      group,
      choice[group] === 'logged' ? 'this' : 'other',
    ])
  ) as LinkSupplies;
}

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
         -- From a synced workout a hand-logged one can be picked too.
         AND ($5::boolean
           AND lower(trim(COALESCE(source, ''))) IN ('', 'manual', 'sparky', 'hevy', 'workout preset', 'workout plan')
           OR source IS NOT NULL AND lower(trim(source)) NOT IN ('manual', 'sparky')
             AND lower(trim(source)) NOT IN ('', 'hevy', 'workout preset', 'workout plan')
             AND source_id IS NOT NULL)
         AND exercise_name IS DISTINCT FROM 'Active Calories'
         AND id <> ALL($3::uuid[])
         AND (calorie_link_id IS NULL OR calorie_link_id = $4::uuid)
       ORDER BY entry_time ASC NULLS LAST, sort_order ASC NULLS LAST, created_at ASC`,
      [userId, first.entry_date, workoutIds, linkId ?? null, anchorSynced]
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
      const linkedToThis = rows.some(
        (row) => linkId && row.calorie_link_id === linkId
      );
      if (
        anchorSynced &&
        !linkedToThis &&
        !isLoggedWorkoutSource(head.source) &&
        !canPairSynced(workout, rows, tz)
      ) {
        continue;
      }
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
        details: detailsOf(rows),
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
      details: detailsOf(workout),
      link: linkInForce
        ? {
            resolution: mirrorResolution(
              workout.find((row) => row.calorie_link_id)!
                .calorie_link_resolution!,
              workout.find((row) => row.calorie_link_id)!.calorie_link_role
            ),
            synced_entry_id: linkedSynced?.id ?? null,
            ...(linkedGroups[0] ? { supplies: suppliesSeenFrom(workout) } : {}),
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

export async function clearCalorieLinkWithClient(
  client: PoolClient,
  userId: string,
  linkId: string
): Promise<void> {
  await client.query(
    `UPDATE exercise_entries
     SET calories_applied = NULL, calorie_link_id = NULL,
         calorie_link_resolution = NULL, calorie_link_role = NULL,
         link_supplies = NULL, updated_at = NOW()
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

interface LinkMemberRow {
  id: string;
  source: string | null;
  calorie_link_id: string;
  calorie_link_resolution: CalorieLinkResolution | null;
  calorie_link_role: CalorieLinkRole | null;
  calories_applied: number | null;
  link_supplies: string[] | null;
}

const LINK_MEMBER_COLUMNS = `id, source, calorie_link_id, calorie_link_resolution,
            calorie_link_role, link_supplies, calories_applied::float8 AS calories_applied`;

/** What the SparkyFitness side counts in total, which `custom` must keep. */
function countedManualTotal(rows: readonly LinkMemberRow[]): number {
  return rows
    .filter((row) => calorieLinkSideOf(row) === 'manual')
    .reduce((sum, row) => sum + (Number(row.calories_applied) || 0), 0);
}

/**
 * Take entries that are about to be deleted out of their links. A link whose
 * two sides both keep an entry survives and is re-applied to the ones that are
 * left. A link that would lose a side is cleared whole, so the survivor counts
 * its own estimate again. A no-op for entries that are not linked.
 */
export async function clearCalorieLinksOfEntriesWithClient(
  client: PoolClient,
  userId: string,
  entryIds: readonly string[],
  options: { rememberForResync?: boolean } = {}
): Promise<void> {
  if (entryIds.length === 0) return;
  const members = await client.query<LinkMemberRow>(
    `SELECT ${LINK_MEMBER_COLUMNS}
     FROM exercise_entries
     WHERE user_id = $1
       AND calorie_link_id IN (
         SELECT calorie_link_id FROM exercise_entries
         WHERE user_id = $1
           AND id = ANY($2::uuid[])
           AND calorie_link_id IS NOT NULL
       )
     FOR UPDATE`,
    [userId, entryIds]
  );
  const removing = new Set(entryIds);
  const links = new Map<string, LinkMemberRow[]>();
  for (const row of members.rows) {
    const rows = links.get(row.calorie_link_id) ?? [];
    rows.push(row);
    links.set(row.calorie_link_id, rows);
  }
  for (const [linkId, rows] of links) {
    const sidesLeft = new Set(
      rows.filter((row) => !removing.has(row.id)).map(calorieLinkSideOf)
    );
    const survives = sidesLeft.size === 2;
    const leaving = survives
      ? rows.filter((row) => removing.has(row.id))
      : rows;
    if (!survives && options.rememberForResync) {
      await rememberLinkWithClient(client, userId, linkId, rows, removing);
    }
    await client.query(
      `UPDATE exercise_entries
       SET calories_applied = NULL, calorie_link_id = NULL,
           calorie_link_resolution = NULL, calorie_link_role = NULL,
           link_supplies = NULL, updated_at = NOW()
       WHERE user_id = $1 AND id = ANY($2::uuid[])`,
      [userId, leaving.map((row) => row.id)]
    );
    if (survives) {
      await reapplyCalorieLinkWithClient(
        client,
        userId,
        linkId,
        countedManualTotal(rows)
      );
    }
  }
}

interface RememberedEntryRow {
  id: string;
  source: string | null;
  source_id: string | null;
  exercise_id: string | null;
  entry_date: string;
  calories_applied: string | number | null;
  calorie_link_resolution: CalorieLinkResolution;
  link_supplies: string[] | null;
}

/**
 * A sync is removing one side of a link. Keep what is needed to make the link
 * again when the provider sends the same workout back.
 */
async function rememberLinkWithClient(
  client: PoolClient,
  userId: string,
  linkId: string,
  members: readonly LinkMemberRow[],
  removing: ReadonlySet<string>
): Promise<void> {
  const survivor = members.find((row) => !removing.has(row.id));
  if (!survivor) return;
  const result = await client.query<RememberedEntryRow>(
    `SELECT id, source, source_id, exercise_id,
            TO_CHAR(entry_date, 'YYYY-MM-DD') AS entry_date, calories_applied,
            calorie_link_resolution, link_supplies
     FROM exercise_entries
     WHERE user_id = $1 AND calorie_link_id = $2::uuid
     ORDER BY sort_order ASC NULLS LAST, created_at ASC`,
    [userId, linkId]
  );
  const removed = result.rows.filter((row) => removing.has(row.id));
  const kept = result.rows.find((row) => row.id === survivor.id);
  const first = removed[0];
  if (!kept || !first?.source) return;
  // A workout logged here is never re-sent by a sync.
  if (removed.some((row) => isLoggedWorkoutSource(row.source))) return;
  // Without a provider id, source_id falls back to the library exercise's id,
  // which a different workout would share.
  const sourceIds = removed.flatMap((row) =>
    row.source_id && row.source_id !== row.exercise_id ? [row.source_id] : []
  );
  if (sourceIds.length === 0) return;
  const resolution =
    calorieLinkSideOf(survivor) === 'synced'
      ? mirrorResolution(kept.calorie_link_resolution, 'secondary')
      : kept.calorie_link_resolution;
  const total = result.rows.reduce(
    (sum, row) => sum + (Number(row.calories_applied) || 0),
    0
  );
  await client.query(
    `INSERT INTO workout_link_memories
       (user_id, surviving_entry_id, source, source_ids, entry_date,
        resolution, custom_calories, surviving_supplies)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (surviving_entry_id) DO UPDATE SET
       source = EXCLUDED.source, source_ids = EXCLUDED.source_ids,
       entry_date = EXCLUDED.entry_date, resolution = EXCLUDED.resolution,
       custom_calories = EXCLUDED.custom_calories,
       surviving_supplies = EXCLUDED.surviving_supplies, created_at = NOW()`,
    [
      userId,
      kept.id,
      first.source,
      sourceIds,
      first.entry_date,
      resolution,
      resolution === 'custom' ? total : null,
      kept.link_supplies,
    ]
  );
}

async function forgetLinksOfEntriesWithClient(
  client: PoolClient,
  userId: string,
  entryIds: readonly string[]
): Promise<void> {
  await client.query(
    `DELETE FROM workout_link_memories
     WHERE user_id = $1 AND surviving_entry_id = ANY($2::uuid[])`,
    [userId, entryIds]
  );
}

interface LinkMemoryRow {
  surviving_entry_id: string;
  resolution: CalorieLinkResolution;
  custom_calories: string | number | null;
  surviving_supplies: string[] | null;
  returned_entry_id: string;
}

/**
 * Make again the links whose synced side a sync removed and has now brought
 * back. Call it once the whole import is saved. Never throws: an import that
 * succeeded must not fail because a link could not be restored.
 */
export async function restoreRememberedCalorieLinks(
  userId: string
): Promise<void> {
  try {
    // Read before taking a connection: it takes one of its own.
    const tz = await loadUserTimezone(userId);
    const client = await getClient(userId);
    try {
      const pending: { rows: LinkMemoryRow[] } = await client.query(
        `SELECT m.surviving_entry_id, m.resolution, m.custom_calories,
                m.surviving_supplies, n.id AS returned_entry_id
         FROM workout_link_memories m
         JOIN exercise_entries s
           ON s.id = m.surviving_entry_id AND s.calorie_link_id IS NULL
          AND s.entry_date = m.entry_date
         JOIN LATERAL (
           SELECT e.id FROM exercise_entries e
           WHERE e.user_id = m.user_id AND e.source = m.source
             AND e.source_id = ANY(m.source_ids)
             AND e.entry_date = m.entry_date AND e.calorie_link_id IS NULL
           ORDER BY e.sort_order ASC NULLS LAST, e.created_at ASC
           LIMIT 1
         ) n ON TRUE
         WHERE m.user_id = $1`,
        [userId]
      );
      if (!pending?.rows.length) return;
      for (const selected of pending.rows) {
        try {
          await client.query('BEGIN');
          await lockCalorieLinkParticipantsWithClient(client, userId, [
            selected.surviving_entry_id,
            selected.returned_entry_id,
          ]);
          // Read again under the lock: the person may have linked either one,
          // or the memory may have been replaced by a newer choice.
          const current: { rows: LinkMemoryRow[] } = await client.query(
            `SELECT m.surviving_entry_id, m.resolution, m.custom_calories,
                    m.surviving_supplies, n.id AS returned_entry_id
             FROM workout_link_memories m
             JOIN exercise_entries s
               ON s.id = m.surviving_entry_id AND s.calorie_link_id IS NULL
              AND s.entry_date = m.entry_date
             JOIN exercise_entries n
               ON n.id = $3 AND n.user_id = m.user_id
              AND n.source = m.source AND n.source_id = ANY(m.source_ids)
              AND n.entry_date = m.entry_date AND n.calorie_link_id IS NULL
             WHERE m.user_id = $1 AND m.surviving_entry_id = $2`,
            [userId, selected.surviving_entry_id, selected.returned_entry_id]
          );
          const memory = current.rows[0];
          if (!memory) {
            await client.query('ROLLBACK');
            continue;
          }
          const supplies = memory.surviving_supplies;
          await setCalorieLinkWithClient(
            client,
            userId,
            tz,
            memory.surviving_entry_id,
            {
              synced_entry_id: memory.returned_entry_id,
              resolution: memory.resolution,
              ...(memory.custom_calories === null
                ? {}
                : { custom_calories: Number(memory.custom_calories) }),
              ...(supplies
                ? {
                    supplies: Object.fromEntries(
                      LINK_SUPPLY_GROUPS.map((group) => [
                        group,
                        supplies.includes(group) ? 'this' : 'other',
                      ])
                    ) as LinkSupplies,
                  }
                : {}),
            }
          );
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          log('warn', '[CALORIE LINK] Could not restore a link:', error);
        }
      }
    } finally {
      client.release();
    }
  } catch (error) {
    log('warn', '[CALORIE LINK] Could not restore links:', error);
  }
}

/** `clearCalorieLinksOfEntriesWithClient` for a single entry. */
export async function clearCalorieLinkOfEntryWithClient(
  client: PoolClient,
  userId: string,
  entryId: string
): Promise<void> {
  await clearCalorieLinksOfEntriesWithClient(client, userId, [entryId]);
}

/** A session's link as it was before an edit rewrote the session's entries. */
export interface SessionCalorieLink {
  linkId: string;
  resolution: CalorieLinkResolution;
  role: CalorieLinkRole | null;
  supplies: string[] | null;
  partners: {
    id: string;
    role: CalorieLinkRole | null;
    supplies: string[] | null;
  }[];
  customTotal: number;
}

/**
 * Read and lock a logged session's link before its entries are edited. Null
 * when the session is not linked. Pair with
 * `restoreSessionCalorieLinkWithClient` in the same transaction.
 */
export async function captureSessionCalorieLinkWithClient(
  client: PoolClient,
  userId: string,
  presetEntryId: string
): Promise<SessionCalorieLink | null> {
  const linked = await client.query<{ id: string }>(
    `SELECT id FROM exercise_entries
     WHERE user_id = $1 AND exercise_preset_entry_id = $2
       AND calorie_link_id IS NOT NULL`,
    [userId, presetEntryId]
  );
  if (linked.rows.length === 0) return null;
  const sessionIds = linked.rows.map((row) => row.id);
  await lockCalorieLinkParticipantsWithClient(client, userId, sessionIds);
  const members = await client.query<
    LinkMemberRow & { exercise_preset_entry_id: string | null }
  >(
    `SELECT ${LINK_MEMBER_COLUMNS}, exercise_preset_entry_id
     FROM exercise_entries
     WHERE user_id = $1
       AND calorie_link_id = (
         SELECT calorie_link_id FROM exercise_entries
         WHERE user_id = $1 AND id = $2
       )`,
    [userId, sessionIds[0]]
  );
  const own = members.rows.find(
    (row) => row.exercise_preset_entry_id === presetEntryId
  );
  if (!own?.calorie_link_resolution) return null;
  return {
    linkId: own.calorie_link_id,
    resolution: own.calorie_link_resolution,
    role: own.calorie_link_role,
    supplies: own.link_supplies,
    partners: members.rows
      .filter((row) => row.exercise_preset_entry_id !== presetEntryId)
      .map((row) => ({
        id: row.id,
        role: row.calorie_link_role,
        supplies: row.link_supplies,
      })),
    customTotal: countedManualTotal(members.rows),
  };
}

/**
 * Put every entry the edited session now holds, added ones included, back in
 * its link and re-apply the calories. Nothing happens when the edit left the
 * session empty: the link was cleared as its last entry was removed.
 */
export async function restoreSessionCalorieLinkWithClient(
  client: PoolClient,
  userId: string,
  presetEntryId: string,
  link: SessionCalorieLink
): Promise<void> {
  const joined = await client.query(
    `UPDATE exercise_entries
     SET calorie_link_id = $3::uuid, calorie_link_resolution = $4,
         calorie_link_role = $5, link_supplies = $6, updated_at = NOW()
     WHERE user_id = $1 AND exercise_preset_entry_id = $2
     RETURNING id`,
    [
      userId,
      presetEntryId,
      link.linkId,
      link.resolution,
      link.role,
      link.supplies,
    ]
  );
  if (joined.rows.length === 0) return;
  for (const partner of link.partners) {
    await client.query(
      `UPDATE exercise_entries
       SET calorie_link_id = $3::uuid, calorie_link_resolution = $4,
           calorie_link_role = $5, link_supplies = $6, updated_at = NOW()
       WHERE user_id = $1 AND id = $2`,
      [
        userId,
        partner.id,
        link.linkId,
        link.resolution,
        partner.role,
        partner.supplies,
      ]
    );
  }
  await reapplyCalorieLinkWithClient(
    client,
    userId,
    link.linkId,
    link.customTotal
  );
}

/**
 * A provider sync can add exercises to a session that is already linked. Join
 * them to the session's link so their calories are not counted on top of it.
 */
export async function adoptUnlinkedSessionEntriesWithClient(
  client: PoolClient,
  userId: string,
  presetEntryIds: readonly string[]
): Promise<void> {
  if (presetEntryIds.length === 0) return;
  const partial = await client.query<{ id: string }>(
    `SELECT DISTINCT e.exercise_preset_entry_id AS id
     FROM exercise_entries e
     WHERE e.user_id = $1
       AND e.exercise_preset_entry_id = ANY($2::uuid[])
       AND e.calorie_link_id IS NULL
       AND EXISTS (
         SELECT 1 FROM exercise_entries l
         WHERE l.user_id = $1
           AND l.exercise_preset_entry_id = e.exercise_preset_entry_id
           AND l.calorie_link_id IS NOT NULL
       )`,
    [userId, presetEntryIds]
  );
  for (const session of partial.rows) {
    const link = await captureSessionCalorieLinkWithClient(
      client,
      userId,
      session.id
    );
    if (link) {
      await restoreSessionCalorieLinkWithClient(
        client,
        userId,
        session.id,
        link
      );
    }
  }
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
         link_supplies = NULL, updated_at = NOW()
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

/**
 * A synced workout that exercises can be added to: it must be on its own, since
 * a linked one already has its other copy.
 */
export async function getUnlinkedSyncedWorkout(
  userId: string,
  actingUserId: string,
  entryId: string
): Promise<{
  entry_date: string;
  entry_time: string | null;
  name: string | null;
}> {
  const client = await getClient(userId, actingUserId);
  try {
    const rows = await loadWorkoutEntries(client, userId, entryId, false);
    if (!isSyncedAnchor(rows)) {
      throw new CalorieLinkError(
        'Exercises can only be added to a synced workout.',
        400
      );
    }
    if (rows.some((row) => row.calorie_link_id)) {
      throw new CalorieLinkError(
        'This workout is already linked. Unlink it first.',
        409
      );
    }
    const first = rows[0]!;
    const preset: { rows: { name: string | null }[] } | null =
      first.exercise_preset_entry_id
        ? await client.query(
            'SELECT name FROM exercise_preset_entries WHERE id = $1 AND user_id = $2',
            [first.exercise_preset_entry_id, userId]
          )
        : null;
    return {
      entry_date: first.entry_date,
      entry_time:
        rows.find((row) => row.entry_time)?.entry_time?.slice(0, 5) ?? null,
      name: preset?.rows[0]?.name ?? first.exercise_name,
    };
  } finally {
    client.release();
  }
}

/** Whether the synced entry is linked to one of these entries. */
export async function isSyncedEntryLinkedTo(
  userId: string,
  actingUserId: string,
  syncedEntryId: string,
  entryIds: readonly string[]
): Promise<boolean> {
  const client = await getClient(userId, actingUserId);
  try {
    const result = await client.query(
      `SELECT 1 FROM exercise_entries synced
       JOIN exercise_entries logged
         ON logged.calorie_link_id = synced.calorie_link_id
        AND logged.user_id = synced.user_id
       WHERE synced.user_id = $1 AND synced.id = $2
         AND logged.id = ANY($3::uuid[])
       LIMIT 1`,
      [userId, syncedEntryId, entryIds]
    );
    return result.rows.length > 0;
  } finally {
    client.release();
  }
}

/**
 * `setCalorieLink` inside the caller's transaction, with their timezone.
 * Without a `resolution` the synced calories count, or the logged ones when
 * the synced copy has none; read under the row locks, so a sync landing just
 * before cannot leave the choice out of step.
 */
export async function setCalorieLinkWithClient(
  client: PoolClient,
  userId: string,
  tz: string,
  entryId: string,
  body: Omit<SetCalorieLinkRequest, 'resolution'> &
    Partial<Pick<SetCalorieLinkRequest, 'resolution'>>
): Promise<SetCalorieLinkResponse> {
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
  // Picked from the synced side: the same link, made from the logged workout.
  if (anchorSynced && isLoggedWorkoutSource(picked.source)) {
    if (picked.entry_date !== workout[0]!.entry_date) {
      throw new CalorieLinkError('Both workouts must be on the same day.', 400);
    }
    // It may have been linked elsewhere since it was offered.
    if (
      syncedRows.some(
        (row) => row.calorie_link_id && row.calorie_link_id !== existingLinkId
      )
    ) {
      throw new CalorieLinkError(
        'That workout is already linked to another workout.',
        409
      );
    }
    if (existingLinkId) {
      await clearCalorieLinkWithClient(client, userId, existingLinkId);
    }
    const flip = (side: 'this' | 'other' | undefined) =>
      side && (side === 'this' ? 'other' : 'this');
    await setCalorieLinkWithClient(client, userId, tz, picked.id, {
      synced_entry_id: entryId,
      resolution:
        body.resolution && mirrorResolution(body.resolution, 'secondary'),
      custom_calories: body.custom_calories,
      ...(body.supplies
        ? {
            supplies: Object.fromEntries(
              LINK_SUPPLY_GROUPS.flatMap((group) => {
                const side = flip(body.supplies?.[group]);
                return side ? [[group, side]] : [];
              })
            ),
          }
        : {}),
    });
    const counted = await client.query<{
      id: string;
      calories_applied: number | null;
    }>(
      `SELECT id, calories_applied::float8 AS calories_applied
       FROM exercise_entries WHERE user_id = $1 AND id = ANY($2::uuid[])`,
      [userId, [...workoutIds]]
    );
    return {
      applied: counted.rows.map((row) => ({
        entry_id: row.id,
        calories_applied: row.calories_applied,
      })),
    };
  }
  if (
    anchorSynced &&
    syncedRows.length > 0 &&
    !canPairSynced(workout, syncedRows, tz)
  ) {
    throw new CalorieLinkError(
      'Two workouts from the same source can only be linked when they overlap in time.',
      400
    );
  }
  if (
    syncedRows.length === 0 ||
    syncedRows.some(
      (row) =>
        isLoggedWorkoutSource(row.source) ||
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

  // A daily aggregate is not a session.
  if (syncedRows.some((row) => row.exercise_name === 'Active Calories')) {
    throw new CalorieLinkError(
      'That entry is not a synced workout that can be linked.',
      400
    );
  }

  // Keep what the person chose before, when the partner is unchanged.
  const keepsPartner =
    !!existingLinkId &&
    syncedRows.some((row) => row.calorie_link_id === existingLinkId);
  const chosen: LinkSupplies = {
    ...(keepsPartner
      ? suppliesSeenFrom(workout)
      : defaultSuppliesOf(workout, syncedRows)),
    ...body.supplies,
  };
  const supplied = (side: 'this' | 'other') =>
    LINK_SUPPLY_GROUPS.filter((group) => chosen[group] === side);
  // A preset or plan entry reads as the synced side by its source, so it
  // needs the role stored, as two synced workouts do.
  const storesRole = !isCalorieLinkWorkoutSource(workout[0]!.source);

  if (existingLinkId)
    await clearCalorieLinkWithClient(client, userId, existingLinkId);
  await forgetLinksOfEntriesWithClient(client, userId, [
    ...workoutIds,
    ...syncedRows.map((row) => row.id),
  ]);

  const estimates = workout.map((row) => row.calories_burned);
  const syncedTotal = syncedRows.reduce(
    (sum, row) => sum + row.calories_burned,
    0
  );
  const resolution =
    body.resolution ?? (syncedTotal > 0 ? 'synced' : 'sparkyfitness');
  const resolved = resolveLinkedCalories({
    manualTotal: estimates.reduce((sum, value) => sum + value, 0),
    syncedTotal,
    resolution,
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
             link_supplies = $7, updated_at = NOW()
         WHERE id = $1 AND user_id = $2`,
      [
        row.id,
        userId,
        applied[index],
        linkId,
        resolution,
        storesRole ? 'primary' : null,
        supplied('this'),
      ]
    );
  }
  for (const row of syncedRows) {
    await client.query(
      `UPDATE exercise_entries
         SET calories_applied = $3, calorie_link_id = $4::uuid,
             calorie_link_resolution = $5, calorie_link_role = $6,
             link_supplies = $7, updated_at = NOW()
         WHERE id = $1 AND user_id = $2`,
      [
        row.id,
        userId,
        resolved.syncedCounted,
        linkId,
        resolution,
        storesRole ? 'secondary' : null,
        supplied('other'),
      ]
    );
  }
  return {
    applied: workout.map((row, index) => ({
      entry_id: row.id,
      calories_applied: applied[index] ?? null,
    })),
  };
}

async function setCalorieLink(
  userId: string,
  actingUserId: string,
  entryId: string,
  body: SetCalorieLinkRequest
): Promise<SetCalorieLinkResponse> {
  const tz = await loadUserTimezone(userId);
  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');
    const result = await setCalorieLinkWithClient(
      client,
      userId,
      tz,
      entryId,
      body
    );
    await client.query('COMMIT');
    return result;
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
    await clearCalorieLinkWithClient(client, userId, linkId);
    await forgetLinksOfEntriesWithClient(
      client,
      userId,
      workout.map((row) => row.id)
    );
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
