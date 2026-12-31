import type { PoolClient } from 'pg';
import type {
  AchievementDayFacts,
  AchievementDayPart,
  AchievementDayTargets,
  AchievementMark,
  AchievementQuestProgress,
  AwardBadgeEvent,
  AwardEvent,
} from '@workspace/shared';
import {
  isFeatureEnabledAnywhere,
  type FeatureChoices,
} from '@workspace/shared';
import { withClient, withTransaction } from '../db/clientScope.js';
import { getSystemClient } from '../db/poolManager.js';
import type { DatabaseClient } from '../db/clientScope.js';
import { mainSleepOrderSql } from '../utils/mainSleepOrderSql.js';
import { supplementCountable, supplementFixedAgg } from './supplementSql.js';
import { isUniqueViolationOn } from '../utils/uniqueViolation.js';

/**
 * Achievements storage. The person's diary and their own results are read as
 * that person (RLS applies). The results are written through the owner pool,
 * because the app role has no write policy on them. Every save of a scoring
 * run uses the client that holds the person's lock.
 */

export interface XpProfileRow {
  user_id: string;
  started_at: Date;
  start_day: string | null;
  total_xp: number;
  last_seen_level: number;
  rescore_from: string | null;
  rescore_reason: string | null;
  /** The account is older than the feature. */
  joined_before: boolean;
  signup_year: number;
}

export interface XpDailyDetail {
  parts: AchievementDayPart[];
  capped: boolean;
  targets: AchievementDayTargets;
}

export interface XpDailyRow {
  day: string;
  xp: number;
  quest_xp: number;
  detail: XpDailyDetail;
  facts: AchievementDayFacts;
  rules_version: number;
}

export interface XpWeeklyRow {
  week_start: string;
  quests: AchievementQuestProgress[];
  active_days: number;
  streak_weeks: number;
  streak_passes: number;
  streak_towards_pass: number;
  used_pass: boolean;
  rules_version: number;
}

export interface UserBadgeRow {
  badge: string;
  tier: number;
  source: 'live' | 'event' | 'early_supporter';
  year: number | null;
  earned_on: string;
  seen: boolean;
  /** Still inside the time in which it goes away with its data. */
  settling: boolean;
}

export interface LoggedDay {
  protein: number;
  food: boolean;
  sleepSeconds: number;
  mood: boolean;
  mindfulness: boolean;
  routine: boolean;
}

export type DayMark = AchievementMark & { day: string };

export interface QueuedPerson {
  userId: string;
  days: string[];
  ids: string[];
}

export interface LeaderboardRow {
  handle: string;
  total_xp: number;
  period_xp: number;
  is_me: boolean;
}

async function withSystem<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getSystemClient();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

const own = (userId: string) => ({ targetUserId: userId, actorUserId: userId });

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

/**
 * Takes the waiting days of up to `people` persons whose oldest change is at
 * least `quietSeconds` old. The rows stay, claimed for `leaseSeconds`, until
 * ackDays; a day queued again meanwhile is a row of its own.
 */
async function takeDays(
  people: number,
  quietSeconds: number,
  leaseSeconds: number
): Promise<QueuedPerson[]> {
  return withSystem(async (client) => {
    const { rows } = await client.query<{
      id: string;
      user_id: string;
      day: string;
    }>(
      `WITH due AS (
         SELECT user_id FROM xp_score_queue
          WHERE claimed_until IS NULL OR claimed_until < now()
          GROUP BY user_id
         HAVING MIN(queued_at) <= now() - make_interval(secs => $2)
          ORDER BY MIN(queued_at)
          LIMIT $1
       ), taken AS (
         SELECT q.id FROM xp_score_queue q JOIN due USING (user_id)
          WHERE q.claimed_until IS NULL OR q.claimed_until < now()
          FOR UPDATE OF q SKIP LOCKED
       )
       UPDATE xp_score_queue q
          SET claimed_until = now() + make_interval(secs => $3)
         FROM taken t
        WHERE q.id = t.id
       RETURNING q.id::text AS id, q.user_id, TO_CHAR(q.day, 'YYYY-MM-DD') AS day`,
      [people, quietSeconds, leaseSeconds]
    );
    const byUser = new Map<string, { ids: string[]; days: Set<string> }>();
    for (const row of rows) {
      const entry = byUser.get(row.user_id) ?? { ids: [], days: new Set() };
      entry.ids.push(row.id);
      entry.days.add(row.day);
      byUser.set(row.user_id, entry);
    }
    return [...byUser].map(([userId, { ids, days }]) => ({
      userId,
      ids,
      days: [...days].sort(),
    }));
  });
}

async function ackDays(ids: readonly string[]): Promise<void> {
  await withSystem((client) =>
    client.query('DELETE FROM xp_score_queue WHERE id = ANY($1::bigint[])', [
      ids,
    ])
  );
}

async function releaseDays(ids: readonly string[]): Promise<void> {
  await withSystem((client) =>
    client.query(
      'UPDATE xp_score_queue SET claimed_until = NULL WHERE id = ANY($1::bigint[])',
      [ids]
    )
  );
}

/**
 * Keeps the claimed days that have not begun for the person until their
 * midnight, so an entry logged ahead is scored as its day starts. Returns the
 * ids held, which must not be acknowledged.
 */
async function holdDaysAhead(
  ids: readonly string[],
  today: string,
  timezone: string
): Promise<Set<string>> {
  return withSystem(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE xp_score_queue
          SET claimed_until = day::timestamp AT TIME ZONE $3
        WHERE id = ANY($1::bigint[]) AND day > $2::date
       RETURNING id::text AS id`,
      [ids, today, timezone]
    );
    return new Set(rows.map((r) => r.id));
  });
}

/** Queues everyone never scored, or marked to be scored again, once each. */
async function enqueuePending(): Promise<void> {
  await withSystem((client) =>
    client.query(
      `INSERT INTO xp_score_queue (user_id, day)
       SELECT p.user_id, CURRENT_DATE FROM xp_profile p
        WHERE (p.start_day IS NULL OR p.rescore_from IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM xp_score_queue q
                           WHERE q.user_id = p.user_id AND q.day <= CURRENT_DATE)`
    )
  );
}

/**
 * Queues the last days for everyone. The day after today is in it because it
 * has already begun for some; the scorer drops a day that has not.
 */
async function enqueueRecentDays(daysBack: number): Promise<void> {
  await withSystem((client) =>
    client.query(
      `INSERT INTO xp_score_queue (user_id, day)
       SELECT p.user_id, CURRENT_DATE - back
         FROM xp_profile p CROSS JOIN generate_series(-1, $1::int) AS back`,
      [daysBack]
    )
  );
}

async function enqueueChallengeMembers(challengeId: string): Promise<void> {
  await withSystem((client) =>
    client.query(
      `INSERT INTO xp_score_queue (user_id, day)
       SELECT DISTINCT user_id, CURRENT_DATE FROM challenge_results
        WHERE challenge_id = $1`,
      [challengeId]
    )
  );
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** One person is scored by one worker at a time, on any instance. */
async function withPersonLock<T>(
  userId: string,
  fn: (lock: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getSystemClient();
  const key = `xp-score:${userId}`;
  let unlocked = false;
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [key]);
    try {
      return await fn(client);
    } finally {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [key]);
      unlocked = true;
    }
  } finally {
    // A session lock that could not be released goes with the connection.
    client.release(unlocked ? undefined : true);
  }
}

async function transactionOn<T>(
  lock: PoolClient,
  fn: () => Promise<T>
): Promise<T> {
  await lock.query('BEGIN');
  try {
    const result = await fn();
    await lock.query('COMMIT');
    return result;
  } catch (error) {
    await lock.query('ROLLBACK');
    throw error;
  }
}

/** The person's profile, made on first use; null when the account is gone. */
async function ensureProfile(userId: string): Promise<XpProfileRow | null> {
  return withSystem(async (client) => {
    await client.query(
      `INSERT INTO xp_profile (user_id, started_at)
       SELECT id, LEAST(created_at::timestamptz, now()) FROM "user" WHERE id = $1
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );
    const { rows } = await client.query<XpProfileRow>(
      `SELECT p.user_id, p.started_at, TO_CHAR(p.start_day, 'YYYY-MM-DD') AS start_day,
              p.total_xp, p.last_seen_level,
              TO_CHAR(p.rescore_from, 'YYYY-MM-DD') AS rescore_from, p.rescore_reason,
              u.created_at::timestamptz < p.started_at AS joined_before,
              EXTRACT(YEAR FROM u.created_at)::int AS signup_year
         FROM xp_profile p JOIN "user" u ON u.id = p.user_id
        WHERE p.user_id = $1`,
      [userId]
    );
    return rows[0] ?? null;
  });
}

// ---------------------------------------------------------------------------
// Limited events
// ---------------------------------------------------------------------------

const EVENT_COLUMNS = `id, active, title, description, TO_CHAR(starts, 'YYYY-MM-DD') AS starts,
  TO_CHAR(ends, 'YYYY-MM-DD') AS ends, goal, target, icon, color`;

/**
 * Stores events. `current` is the project's live list: it updates an event
 * until it has started somewhere (the first place is at UTC+14), and always
 * its `active`. The copy in a release only adds what is missing, so it never
 * brings back an event that was called off.
 */
async function saveEvents(
  events: readonly AwardEvent[],
  current: boolean
): Promise<void> {
  if (!events.length) return;
  const columns = [
    'title',
    'description',
    'starts',
    'ends',
    'goal',
    'target',
    'icon',
    'color',
  ];
  await withSystem((client) =>
    client.query(
      `INSERT INTO award_events AS e (id, active, ${columns.join(', ')})
       SELECT r.id, r.active, ${columns.map((c) => `r.${c}`).join(', ')}
         FROM jsonb_to_recordset($1::jsonb)
           AS r(id text, active boolean, title text, description text, starts date,
                ends date, goal text, target int, icon text, color text)
       ON CONFLICT (id) ${
         current
           ? `DO UPDATE SET active = EXCLUDED.active, updated_at = now(), ${columns
               .map(
                 (c) => `${c} = CASE
                   WHEN now() < (e.starts::timestamp AT TIME ZONE 'UTC') - INTERVAL '14 hours'
                   THEN EXCLUDED.${c} ELSE e.${c} END`
               )
               .join(', ')}
              WHERE ROW(e.active, ${columns.map((c) => `e.${c}`).join(', ')})
                    IS DISTINCT FROM
                    ROW(EXCLUDED.active, ${columns.map((c) => `EXCLUDED.${c}`).join(', ')})`
           : 'DO NOTHING'
       }`,
      [JSON.stringify(events)]
    )
  );
}

/** Events whose dates touch `from` to `to`. */
async function getEvents(
  client: DatabaseClient,
  from: string,
  to: string
): Promise<AwardEvent[]> {
  const { rows } = await client.query(
    `SELECT ${EVENT_COLUMNS} FROM award_events
      WHERE ends >= $1 AND starts <= $2 ORDER BY award_events.starts, id`,
    [from, to]
  );
  return rows as AwardEvent[];
}

/** What the Events page needs, read as the person. */
async function getEventsFor(
  userId: string,
  from: string,
  to: string
): Promise<{
  events: AwardEvent[];
  days: { day: string; facts: AchievementDayFacts }[];
  earned: { badge: string; earned_on: string }[];
}> {
  return withClient(own(userId), async (client) => {
    const events = await getEvents(client, from, to);
    if (!events.length) return { events, days: [], earned: [] };
    const days = await client.query<{
      day: string;
      facts: AchievementDayFacts;
    }>(
      `SELECT TO_CHAR(day, 'YYYY-MM-DD') AS day, facts FROM xp_daily
        WHERE user_id = $1 AND day >= $2 ORDER BY xp_daily.day`,
      [userId, events[0]!.starts]
    );
    const earned = await client.query<{ badge: string; earned_on: string }>(
      `SELECT badge, TO_CHAR(earned_on, 'YYYY-MM-DD') AS earned_on
         FROM user_badges WHERE user_id = $1 AND source = 'event'`,
      [userId]
    );
    return { events, days: days.rows, earned: earned.rows };
  });
}

/** Whether the person had logged anything before Achievements began for them. */
async function loggedBefore(userId: string, at: Date): Promise<boolean> {
  return withClient(own(userId), async (client) => {
    const { rows } = await client.query<{ logged: boolean }>(
      `SELECT ${[
        'food_entries',
        'exercise_entries',
        'check_in_measurements',
        'sleep_entries',
        'water_intake_entries',
        'mood_entries',
        'mindfulness_sessions',
      ]
        .map(
          (t) =>
            `EXISTS (SELECT 1 FROM ${t} WHERE user_id = $1 AND created_at < $2)`
        )
        .join(' OR ')}
        OR EXISTS (SELECT 1 FROM custom_measurements m
                     JOIN custom_categories c ON c.id = m.category_id
                    WHERE m.user_id = $1 AND m.created_at < $2
                      AND c.is_routine AND m.value = 'true')
        OR EXISTS (SELECT 1 FROM daily_health_metrics
                    WHERE user_id = $1 AND created_at < $2
                      AND total_steps > 0) AS logged`,
      [userId, at]
    );
    return rows[0]?.logged === true;
  });
}

async function firstEntryDay(userId: string): Promise<string | null> {
  return withClient(own(userId), async (client) => {
    const { rows } = await client.query<{ day: string | null }>(
      `SELECT TO_CHAR(MIN(entry_date), 'YYYY-MM-DD') AS day
         FROM exercise_entries WHERE user_id = $1`,
      [userId]
    );
    return rows[0]?.day ?? null;
  });
}

/** The person's calculated sleep need in hours; null while it is only the column's default. */
async function getSleepNeed(userId: string): Promise<number | null> {
  return withClient(own(userId), async (client) => {
    const { rows } = await client.query<{ need: string | null }>(
      `SELECT baseline_sleep_need AS need FROM profiles
        WHERE id = $1 AND sleep_need_last_calculated IS NOT NULL`,
      [userId]
    );
    const need = Number(rows[0]?.need);
    return Number.isFinite(need) && need > 0 ? need : null;
  });
}

/** What was logged on each day besides workouts, steps and water. */
async function getLoggedDays(
  userId: string,
  from: string,
  to: string
): Promise<Map<string, LoggedDay>> {
  return withClient(own(userId), async (client) => {
    const { rows } = await client.query<{
      day: string;
      protein: number | null;
      food: boolean | null;
      sleep_seconds: number | null;
      mood: boolean | null;
      mindfulness: boolean | null;
      routine: boolean | null;
    }>(
      `WITH food AS (
         SELECT entry_date, TRUE AS food,
                SUM(COALESCE(protein, 0) * quantity / NULLIF(serving_size, 0))::float8 AS protein
           FROM food_entries
          WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
          GROUP BY entry_date
       ), supplement AS (
         SELECT me.entry_date,
                ${supplementFixedAgg('protein', 'me')}::float8 AS protein
           FROM medication_entries me
          WHERE me.user_id = $1 AND me.entry_date BETWEEN $2 AND $3
            AND ${supplementCountable('me')}
          GROUP BY me.entry_date
       ), sleep AS (
         SELECT DISTINCT ON (entry_date) entry_date,
                COALESCE(NULLIF(time_asleep_in_seconds, 0), duration_in_seconds) AS sleep_seconds
           FROM sleep_entries
          WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
          ORDER BY ${mainSleepOrderSql()}
       ), mood AS (
         SELECT DISTINCT entry_date, TRUE AS mood FROM mood_entries
          WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
       ), mindful AS (
         SELECT DISTINCT entry_date, TRUE AS mindfulness FROM mindfulness_sessions
          WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3 AND duration_seconds > 0
       ), routine AS (
         SELECT DISTINCT m.entry_date, TRUE AS routine
           FROM custom_measurements m
           JOIN custom_categories c ON c.id = m.category_id AND c.is_routine
          WHERE m.user_id = $1 AND m.entry_date BETWEEN $2 AND $3 AND m.value = 'true'
       )
       SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
              COALESCE(food.protein, 0) + COALESCE(supplement.protein, 0) AS protein,
              food, sleep_seconds, mood, mindfulness, routine
         FROM food
         FULL JOIN supplement USING (entry_date)
         FULL JOIN sleep USING (entry_date)
         FULL JOIN mood USING (entry_date)
         FULL JOIN mindful USING (entry_date)
         FULL JOIN routine USING (entry_date)`,
      [userId, from, to]
    );
    return new Map(
      rows.map((r) => [
        r.day,
        {
          protein: Number(r.protein) || 0,
          food: r.food === true,
          sleepSeconds: Number(r.sleep_seconds) || 0,
          mood: r.mood === true,
          mindfulness: r.mindfulness === true,
          routine: r.routine === true,
        },
      ])
    );
  });
}

const DAILY_COLUMNS =
  "TO_CHAR(day, 'YYYY-MM-DD') AS day, xp, quest_xp, detail, facts, rules_version";
const WEEKLY_COLUMNS = `TO_CHAR(week_start, 'YYYY-MM-DD') AS week_start, quests, active_days,
  streak_weeks, streak_passes, streak_towards_pass, used_pass, rules_version`;

async function getDays(
  userId: string,
  from: string,
  to: string
): Promise<XpDailyRow[]> {
  return withClient(own(userId), async (client) => {
    const { rows } = await client.query<XpDailyRow>(
      `SELECT ${DAILY_COLUMNS} FROM xp_daily
        WHERE user_id = $1 AND day BETWEEN $2 AND $3 ORDER BY day`,
      [userId, from, to]
    );
    return rows;
  });
}

/** The best before `day` for every lift and sport, with how many attempts there were. */
async function getBestsBefore(
  lock: PoolClient,
  userId: string,
  day: string
): Promise<AchievementMark[]> {
  const { rows } = await lock.query<AchievementMark>(
    `SELECT kind, item_key AS key, NULL AS name, SUM(attempts)::int AS attempts,
            CASE WHEN kind = 'pace' THEN MIN(value) ELSE MAX(value) END AS value
       FROM xp_bests WHERE user_id = $1 AND day < $2
      GROUP BY kind, item_key`,
    [userId, day]
  );
  return rows;
}

/** Each lift or sport whose marks differ, with the first day they do. */
function changedMarks(
  before: readonly DayMark[],
  after: readonly DayMark[]
): { kind: string; key: string; day: string }[] {
  const asMap = (marks: readonly DayMark[]) =>
    new Map(marks.map((m) => [`${m.day} ${m.kind} ${m.key}`, m]));
  const old = asMap(before);
  const now = asMap(after);
  const first = new Map<string, { kind: string; key: string; day: string }>();
  for (const id of new Set([...old.keys(), ...now.keys()])) {
    const a = old.get(id);
    const b = now.get(id);
    if (a && b && a.value === b.value && a.attempts === b.attempts) continue;
    const { kind, key, day } = (a ?? b)!;
    const item = `${kind} ${key}`;
    if (day < (first.get(item)?.day ?? '9999-12-31'))
      first.set(item, { kind, key, day });
  }
  return [...first.values()];
}

/**
 * Replaces the marks of every day from `from` to `to`. A record is measured
 * against earlier days, so later days of a changed lift or sport are queued,
 * in the same transaction.
 */
async function saveMarks(
  lock: PoolClient,
  userId: string,
  from: string,
  to: string,
  marks: readonly DayMark[],
  startDay: string
): Promise<void> {
  await transactionOn(lock, async () => {
    const { rows: before } = await lock.query<DayMark>(
      `DELETE FROM xp_bests WHERE user_id = $1 AND day BETWEEN $2 AND $3
       RETURNING TO_CHAR(day, 'YYYY-MM-DD') AS day, kind, item_key AS key,
                 value, attempts::int AS attempts, name`,
      [userId, from, to]
    );
    const changed = changedMarks(before, marks);
    if (changed.length)
      await lock.query(
        `INSERT INTO xp_score_queue (user_id, day)
         SELECT DISTINCT $1::uuid, b.day
           FROM xp_bests b
           JOIN jsonb_to_recordset($2::jsonb) AS c(kind text, key text, day date)
             ON c.kind = b.kind AND c.key = b.item_key AND b.day > c.day
          WHERE b.user_id = $1 AND b.day > $3::date AND b.day >= $4::date`,
        [userId, JSON.stringify(changed), to, startDay]
      );
    if (!marks.length) return;
    await lock.query(
      `INSERT INTO xp_bests (user_id, day, kind, item_key, value, attempts, name)
       SELECT $1, r.day, r.kind, r.key, r.value, r.attempts, r.name
         FROM jsonb_to_recordset($2::jsonb)
           AS r(day date, kind text, key text, value float8, attempts int, name text)`,
      [userId, JSON.stringify(marks)]
    );
  });
}

/** Replaces the scores of every day from `from` to `to`; quest XP is kept. */
async function saveDays(
  lock: PoolClient,
  userId: string,
  from: string,
  to: string,
  days: readonly Omit<XpDailyRow, 'quest_xp'>[]
): Promise<void> {
  await transactionOn(lock, async () => {
    await lock.query(
      `DELETE FROM xp_daily
        WHERE user_id = $1 AND day BETWEEN $2 AND $3 AND day <> ALL($4::date[])`,
      [userId, from, to, days.map((d) => d.day)]
    );
    if (!days.length) return;
    await lock.query(
      `INSERT INTO xp_daily (user_id, day, xp, detail, facts, rules_version)
       SELECT $1, r.day, r.xp, r.detail, r.facts, r.rules_version
         FROM jsonb_to_recordset($2::jsonb)
           AS r(day date, xp int, detail jsonb, facts jsonb, rules_version int)
       ON CONFLICT (user_id, day) DO UPDATE
         SET xp = EXCLUDED.xp, detail = EXCLUDED.detail, facts = EXCLUDED.facts,
             rules_version = EXCLUDED.rules_version, updated_at = now()`,
      [userId, JSON.stringify(days)]
    );
  });
}

export interface PersonState {
  days: { day: string; facts: AchievementDayFacts }[];
  weeks: XpWeeklyRow[];
  badges: UserBadgeRow[];
  /** The day each challenge the person finished was closed. */
  challengesFinished: string[];
  /** Each race with an official time, from the start day on. */
  racesFinished: { day: string; distanceKm: number | null }[];
}

const BADGE_COLUMNS = `badge, tier, source, year, TO_CHAR(earned_on, 'YYYY-MM-DD') AS earned_on,
  seen_at IS NOT NULL AS seen`;

/** Everything weeks and badges are worked out from. */
async function getPersonState(
  lock: PoolClient,
  userId: string,
  startDay: string,
  settleHours: number
): Promise<PersonState> {
  const days = await lock.query<PersonState['days'][number]>(
    `SELECT TO_CHAR(day, 'YYYY-MM-DD') AS day, facts FROM xp_daily
      WHERE user_id = $1 ORDER BY day`,
    [userId]
  );
  const weeks = await lock.query<XpWeeklyRow>(
    `SELECT ${WEEKLY_COLUMNS} FROM xp_weekly WHERE user_id = $1 ORDER BY week_start`,
    [userId]
  );
  const badges = await lock.query<UserBadgeRow>(
    `SELECT ${BADGE_COLUMNS}, awarded_at > now() - make_interval(hours => $2) AS settling
       FROM user_badges WHERE user_id = $1`,
    [userId, settleHours]
  );
  // A challenge of at least a week, against someone, in which they scored.
  const finished = await lock.query<{ day: string }>(
    `SELECT TO_CHAR(c.ended_at, 'YYYY-MM-DD') AS day
       FROM challenges c
      WHERE c.ended_at::date >= $2 AND c.end_date - c.start_date >= 6
        AND EXISTS (SELECT 1 FROM challenge_results r
                     WHERE r.challenge_id = c.id AND r.user_id = $1 AND r.total > 0)
        AND EXISTS (SELECT 1 FROM challenge_results r
                     WHERE r.challenge_id = c.id AND r.user_id <> $1)
      ORDER BY c.ended_at`,
    [userId, startDay]
  );
  const races = await lock.query<{ day: string; distance_km: string | null }>(
    `SELECT TO_CHAR(race_date, 'YYYY-MM-DD') AS day, distance_km
       FROM races
      WHERE user_id = $1 AND race_date >= $2 AND official_seconds IS NOT NULL
      ORDER BY race_date`,
    [userId, startDay]
  );
  return {
    racesFinished: races.rows.map((row) => ({
      day: row.day,
      distanceKm: row.distance_km === null ? null : Number(row.distance_km),
    })),
    days: days.rows,
    weeks: weeks.rows,
    badges: badges.rows,
    challengesFinished: finished.rows.map((r) => r.day),
  };
}

export interface PersonResult {
  startDay: string;
  weeks: readonly XpWeeklyRow[];
  /** Quest XP per day, for every day of `weeks`. */
  questXp: Readonly<Record<string, number>>;
  award: readonly {
    badge: string;
    tier: number;
    earnedOn: string;
    source: UserBadgeRow['source'];
    year: number | null;
  }[];
  remove: readonly { badge: string; tier: number }[];
  badgeProgress: Readonly<Record<string, number>>;
  /** The rescore mark this run answered; a newer one stays. */
  rescoredFrom: string | null;
  rescoreReason: string | null;
}

/** Saves weeks, badges and the total together. */
async function savePerson(
  lock: PoolClient,
  userId: string,
  result: PersonResult
): Promise<void> {
  await transactionOn(lock, async () => {
    if (result.weeks.length) {
      await lock.query(
        `INSERT INTO xp_weekly (user_id, week_start, quests, active_days, streak_weeks,
                                streak_passes, streak_towards_pass, used_pass, rules_version)
         SELECT $1, r.week_start, r.quests, r.active_days, r.streak_weeks,
                r.streak_passes, r.streak_towards_pass, r.used_pass, r.rules_version
           FROM jsonb_to_recordset($2::jsonb)
             AS r(week_start date, quests jsonb, active_days int, streak_weeks int,
                  streak_passes int, streak_towards_pass int, used_pass boolean,
                  rules_version int)
         ON CONFLICT (user_id, week_start) DO UPDATE
           SET quests = EXCLUDED.quests, active_days = EXCLUDED.active_days,
               streak_weeks = EXCLUDED.streak_weeks, streak_passes = EXCLUDED.streak_passes,
               streak_towards_pass = EXCLUDED.streak_towards_pass,
               used_pass = EXCLUDED.used_pass, updated_at = now()`,
        [userId, JSON.stringify(result.weeks)]
      );
      await lock.query(
        `UPDATE xp_daily d
            SET quest_xp = COALESCE(($3::jsonb ->> TO_CHAR(d.day, 'YYYY-MM-DD'))::int, 0)
          WHERE d.user_id = $1 AND d.day >= $2`,
        [userId, result.weeks[0]!.week_start, JSON.stringify(result.questXp)]
      );
    }
    if (result.remove.length) {
      await lock.query(
        `DELETE FROM user_badges b
          USING jsonb_to_recordset($2::jsonb) AS r(badge text, tier int)
          WHERE b.user_id = $1 AND b.badge = r.badge AND b.tier = r.tier`,
        [userId, JSON.stringify(result.remove)]
      );
    }
    if (result.award.length) {
      await lock.query(
        `INSERT INTO user_badges (user_id, badge, tier, source, year, earned_on)
         SELECT $1, r.badge, r.tier, r.source, r.year, r."earnedOn"
           FROM jsonb_to_recordset($2::jsonb)
             AS r(badge text, tier int, source text, year int, "earnedOn" date)
         ON CONFLICT DO NOTHING`,
        [userId, JSON.stringify(result.award)]
      );
    }
    await lock.query(
      `UPDATE xp_profile
          SET start_day = COALESCE(start_day, $2),
              total_xp = (SELECT COALESCE(SUM(xp + quest_xp), 0) FROM xp_daily WHERE user_id = $1),
              -- The mark stays while the server switch is off: what is logged
              -- meanwhile is not queued.
              rescore_from = CASE WHEN rescore_from IS NOT DISTINCT FROM $3::date
                                   AND rescore_reason IS NOT DISTINCT FROM $5
                                   AND (SELECT bool_and(enable_achievements) FROM global_settings)
                                   THEN NULL ELSE rescore_from END,
              rescore_reason = CASE WHEN rescore_from IS NOT DISTINCT FROM $3::date
                                     AND rescore_reason IS NOT DISTINCT FROM $5
                                     AND (SELECT bool_and(enable_achievements) FROM global_settings)
                                     THEN NULL ELSE rescore_reason END,
              badge_progress = $4::jsonb,
              updated_at = now()
        WHERE user_id = $1`,
      [
        userId,
        result.startDay,
        result.rescoredFrom,
        JSON.stringify(result.badgeProgress),
        result.rescoreReason,
      ]
    );
  });
}

// ---------------------------------------------------------------------------
// What the person sees
// ---------------------------------------------------------------------------

export type AwardedBadge = Omit<UserBadgeRow, 'settling'> & {
  event: AwardBadgeEvent | null;
};

/** The person's badges, newest first, or one of them. */
async function getBadges(
  client: DatabaseClient,
  userId: string,
  only?: { badge: string; tier: number }
): Promise<AwardedBadge[]> {
  const { rows } = await client.query(
    `SELECT b.badge, b.tier, b.source, b.year,
            TO_CHAR(b.earned_on, 'YYYY-MM-DD') AS earned_on, b.seen_at IS NOT NULL AS seen,
            CASE WHEN e.id IS NOT NULL THEN
              jsonb_build_object('title', e.title, 'icon', e.icon, 'color', e.color)
            END AS event
       FROM user_badges b
       LEFT JOIN award_events e ON b.source = 'event' AND b.badge = 'event:' || e.id
      WHERE b.user_id = $1
        AND ($2::text IS NULL OR (b.badge = $2 AND b.tier = $3))
      ORDER BY b.earned_on DESC, b.badge, b.tier DESC`,
    [userId, only?.badge ?? null, only?.tier ?? null]
  );
  return rows as AwardedBadge[];
}

export interface OverviewRows {
  profile:
    | (Pick<XpProfileRow, 'start_day' | 'total_xp' | 'last_seen_level'> & {
        badge_progress: Record<string, number>;
      })
    | null;
  today: XpDailyRow | null;
  /** Newest first; at most this week and the one before. */
  weeks: XpWeeklyRow[];
  /** Active days of this week. */
  activeOn: string[];
  badges: AwardedBadge[];
  handle: string | null;
  socialHandle: string | null;
}

async function getOverview(
  userId: string,
  today: string,
  weekStart: string
): Promise<OverviewRows> {
  return withClient(own(userId), async (client) => {
    const profile = await client.query<NonNullable<OverviewRows['profile']>>(
      `SELECT TO_CHAR(start_day, 'YYYY-MM-DD') AS start_day, total_xp, last_seen_level, badge_progress
         FROM xp_profile WHERE user_id = $1`,
      [userId]
    );
    const day = await client.query<XpDailyRow>(
      `SELECT ${DAILY_COLUMNS} FROM xp_daily WHERE user_id = $1 AND day = $2`,
      [userId, today]
    );
    const weeks = await client.query<XpWeeklyRow>(
      `SELECT ${WEEKLY_COLUMNS} FROM xp_weekly
        WHERE user_id = $1 ORDER BY xp_weekly.week_start DESC LIMIT 2`,
      [userId]
    );
    const active = await client.query<{ day: string }>(
      `SELECT TO_CHAR(day, 'YYYY-MM-DD') AS day FROM xp_daily
        WHERE user_id = $1 AND day BETWEEN $2 AND $3 AND (facts ->> 'active')::boolean
        ORDER BY xp_daily.day`,
      [userId, weekStart, today]
    );
    const badges = await getBadges(client, userId);
    const member = await client.query<{ handle: string }>(
      'SELECT handle FROM xp_leaderboard_members WHERE user_id = $1',
      [userId]
    );
    const social = await client.query<{ handle: string }>(
      'SELECT handle FROM public.social_profiles WHERE user_id = $1',
      [userId]
    );
    return {
      profile: profile.rows[0] ?? null,
      today: day.rows[0] ?? null,
      weeks: weeks.rows,
      activeOn: active.rows.map((r) => r.day),
      badges,
      handle: member.rows[0]?.handle ?? null,
      socialHandle: social.rows[0]?.handle ?? null,
    };
  });
}

async function markSeen(
  userId: string,
  level: number | null,
  badges: readonly { badge: string; tier: number }[]
): Promise<void> {
  await withSystem((client) =>
    transactionOn(client, async () => {
      if (level !== null) {
        await client.query(
          `UPDATE xp_profile SET last_seen_level = GREATEST(last_seen_level, $2)
            WHERE user_id = $1`,
          [userId, level]
        );
      }
      if (badges.length) {
        await client.query(
          `UPDATE user_badges b SET seen_at = now()
             FROM jsonb_to_recordset($2::jsonb) AS r(badge text, tier int)
            WHERE b.user_id = $1 AND b.badge = r.badge AND b.tier = r.tier
              AND b.seen_at IS NULL`,
          [userId, JSON.stringify(badges)]
        );
      }
    })
  );
}

/**
 * Whether the saved choices show Achievements anywhere. Locks the choices row,
 * so a switch being saved at the same time cannot leave the older answer on
 * the board.
 */
async function lockShownAnywhere(
  client: DatabaseClient,
  userId: string
): Promise<boolean> {
  const { rows } = await client.query<{
    feature_choices: FeatureChoices | null;
  }>(
    'SELECT feature_choices FROM user_preferences WHERE user_id = $1 FOR UPDATE',
    [userId]
  );
  return isFeatureEnabledAnywhere('achievements', {
    choices: rows[0]?.feature_choices ?? {},
    // Only the cycle feature reads this.
    cycleEnabled: null,
  });
}

export type JoinResult = 'joined' | 'child' | 'handle_required' | 'taken';

/**
 * Joins, or changes the handle. A Social handle is used over the one sent.
 * Joins hidden when the feature is already off everywhere, in one step.
 */
async function joinLeaderboard(
  userId: string,
  typed: string | undefined
): Promise<JoinResult> {
  try {
    return await withSystem((client) =>
      transactionOn(client, async (): Promise<JoinResult> => {
        const shown = await lockShownAnywhere(client, userId);
        const social = await client.query<{ handle: string }>(
          'SELECT handle FROM public.social_profiles WHERE user_id = $1 FOR SHARE',
          [userId]
        );
        const handle = social.rows[0]?.handle ?? typed;
        if (!handle) return 'handle_required';
        const { rowCount } = await client.query(
          `INSERT INTO xp_leaderboard_members (user_id, handle, hidden)
           SELECT $1::uuid, $2, $3 WHERE NOT public.social_is_child($1::uuid)
           ON CONFLICT (user_id) DO UPDATE
             SET handle = EXCLUDED.handle, hidden = EXCLUDED.hidden`,
          [userId, handle, !shown]
        );
        return (rowCount ?? 0) > 0 ? 'joined' : 'child';
      })
    );
  } catch (error) {
    if (isUniqueViolationOn(error, 'uq_xp_leaderboard_handle')) return 'taken';
    throw error;
  }
}

async function leaveLeaderboard(userId: string): Promise<void> {
  await withSystem((client) =>
    client.query('DELETE FROM xp_leaderboard_members WHERE user_id = $1', [
      userId,
    ])
  );
}

/**
 * Off on every app takes the person off the board; the row stays. `write`
 * saves the change to the choices, so both commit together or not at all.
 */
async function syncLeaderboardVisibility<T>(
  userId: string,
  write: (client: DatabaseClient) => Promise<T>
): Promise<T> {
  return withTransaction(own(userId), async (client) => {
    await lockShownAnywhere(client, userId);
    const result = await write(client);
    const shown = await lockShownAnywhere(client, userId);
    await client.query('SELECT public.xp_set_leaderboard_hidden($1)', [!shown]);
    return result;
  });
}

/** Null when the person has not joined. */
async function getLeaderboard(
  userId: string,
  from: string,
  to: string
): Promise<LeaderboardRow[] | null> {
  return withClient(own(userId), async (client) => {
    const member = await client.query(
      'SELECT 1 FROM xp_leaderboard_members WHERE user_id = $1',
      [userId]
    );
    if (!member.rows.length) return null;
    const { rows } = await client.query<LeaderboardRow>(
      `SELECT handle, total_xp, period_xp, is_me
         FROM public.xp_leaderboard($1, $2)
        ORDER BY period_xp DESC, handle, total_xp DESC`,
      [from, to]
    );
    return rows;
  });
}

export default {
  takeDays,
  ackDays,
  releaseDays,
  holdDaysAhead,
  enqueuePending,
  enqueueRecentDays,
  enqueueChallengeMembers,
  withPersonLock,
  ensureProfile,
  loggedBefore,
  firstEntryDay,
  getSleepNeed,
  getLoggedDays,
  getDays,
  getBestsBefore,
  saveMarks,
  saveDays,
  getPersonState,
  savePerson,
  saveEvents,
  getEvents,
  getEventsFor,
  getBadges,
  getOverview,
  markSeen,
  joinLeaderboard,
  leaveLeaderboard,
  syncLeaderboardVisibility,
  getLeaderboard,
};
