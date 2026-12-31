import type { PoolClient } from 'pg';
import {
  ACHIEVEMENT_BADGE_SETTLE_HOURS,
  AWARD_EVENT_GRACE_DAYS,
  AWARD_EVENT_PREVIEW_DAYS,
  ACHIEVEMENT_HISTORY_MAX_DAYS,
  ACHIEVEMENT_RULES_VERSION,
  DAILY_SUMMARY_EXERCISE_NAME,
  NO_ACHIEVEMENT_STREAK,
  achievementDayMarks,
  achievementLevelForXp,
  achievementMarkId,
  achievementRecords,
  achievementRules,
  achievementWorkouts,
  addDays,
  addMonths,
  awardEventBadgeId,
  awardEventProgress,
  awardEventState,
  daysBetween,
  daysInRange,
  evaluateAchievementBadges,
  instantToDay,
  isAwardEventOpen,
  isLiveWorkoutSource,
  isPlannedEntryRow,
  nextAchievementStreak,
  planAchievementWeek,
  scoreAchievementDay,
  scoreAchievementQuests,
  todayInZone,
  weekStartOf,
  type AchievementDay,
  type AchievementDayFacts,
  type AchievementDayTargets,
  type AchievementEntry,
  type AchievementEvents,
  type AchievementHistory,
  type AchievementLeaderboard,
  type AchievementLeaderboardPeriod,
  type AchievementMark,
  type AchievementStreak,
  type AchievementsOverview,
  type AchievementsSeenBody,
} from '@workspace/shared';
import achievementRepository, {
  type DayMark,
  type PersonResult,
  type PersonState,
  type XpDailyRow,
  type XpProfileRow,
  type XpWeeklyRow,
} from '../models/achievementRepository.js';
import challengeRepository, {
  type MemberEntryRow,
} from '../models/challengeRepository.js';
import { isAchievementsEnabled } from '../models/globalSettingsRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import { withClient } from '../db/clientScope.js';
import { toChallengeEntry } from './challengeService.js';
import goalService from './goalService.js';
import { assertAllowedText } from './social/common.js';
import { SocialError } from './social/socialError.js';
import { loadUserTimezoneWithClient } from '../utils/timezoneLoader.js';
import { isShuttingDown } from '../utils/shutdownHooks.js';
import { log } from '../config/logging.js';

/** An error the routes answer with its own status and code. */
export class AchievementError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AchievementError';
    this.status = status;
    this.code = code;
  }
}

/** A change is scored once it is this old, so a burst of edits is scored once. */
const QUIET_SECONDS = 30;
const LEASE_SECONDS = 10 * 60;
const PEOPLE_PER_TAKE = 25;
/** One tick keeps taking people for this long; the next tick goes on. */
const TICK_BUDGET_MS = 50_000;
/** Late syncs the triggers cannot see, days that rolled over, weeks that ended. */
const CATCH_UP_DAYS = 3;
/** Days this close together are read as one stretch; none is longer than MAX. */
const JOIN_GAP_DAYS = 7;
const MAX_STRETCH_DAYS = 60;
const HISTORY_STRETCH_DAYS = 366;

export const achievementsEnabled = (): Promise<boolean> =>
  isAchievementsEnabled();

const personTimezone = (userId: string): Promise<string> =>
  withClient({ targetUserId: userId, actorUserId: userId }, (client) =>
    loadUserTimezoneWithClient(client, userId)
  );

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** The person's logged workouts per day, without planned rows and daily totals. */
export function achievementEntriesByDay(
  rows: readonly MemberEntryRow[]
): Map<string, AchievementEntry[]> {
  const byDay = new Map<string, AchievementEntry[]>();
  // A workout with any set checked off or started was tracked live, so its
  // unchecked sets were never lifted and must not count as a best.
  // A live workout not yet ended counts only what was checked off, even with
  // nothing checked off yet: its typed values are not lifts done.
  const unfinished = (row: MemberEntryRow) =>
    row.session !== null &&
    row.session.finished_at === null &&
    isLiveWorkoutSource(row.session.source);
  const tracked = new Set(
    rows
      .filter(
        (row) =>
          unfinished(row) ||
          (row.sets ?? []).some((s) => s.completed_at || s.started_at)
      )
      .map((row) => row.session_id ?? row.id)
  );
  for (const row of rows) {
    if (row.exercise_name === DAILY_SUMMARY_EXERCISE_NAME) continue;
    if (isPlannedEntryRow(row)) continue;
    const list = byDay.get(row.entry_date) ?? [];
    list.push({
      entry: toChallengeEntry(
        tracked.has(row.session_id ?? row.id)
          ? { ...row, sets: (row.sets ?? []).filter((s) => s.completed_at) }
          : row
      ),
      sessionId: row.session_id ?? null,
      sets: (row.sets ?? []).map((s) => ({
        setType: s.set_type,
        completed: s.completed_at !== null,
        started: s.started_at !== null,
        recorded:
          !unfinished(row) &&
          [s.reps, s.duration, s.distance].some((v) => Number(v) > 0),
      })),
    });
    byDay.set(row.entry_date, list);
  }
  return byDay;
}

interface Stretch {
  from: string;
  to: string;
}

/** Sorted days as stretches to read together. */
export function dayStretches(days: readonly string[]): Stretch[] {
  const out: Stretch[] = [];
  for (const day of days) {
    const last = out[out.length - 1];
    if (
      last &&
      daysBetween(last.to, day) <= JOIN_GAP_DAYS &&
      daysBetween(last.from, day) < MAX_STRETCH_DAYS
    )
      last.to = day;
    else out.push({ from: day, to: day });
  }
  return out;
}

interface DayGoals {
  target_steps?: unknown;
  protein?: unknown;
  water_goal_ml?: unknown;
}

const positive = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * What each day is measured against. A past day keeps the goals it was scored
 * with; today, and a day never scored, uses the goals the Diary shows now.
 */
async function targetsFor(
  userId: string,
  { from, to }: Stretch,
  stored: ReadonlyMap<string, XpDailyRow>,
  today: string
): Promise<Map<string, AchievementDayTargets>> {
  const targets = new Map<string, AchievementDayTargets>();
  const open: string[] = [];
  for (const day of daysInRange(from, to)) {
    const kept = day === today ? undefined : stored.get(day)?.detail.targets;
    if (kept) targets.set(day, kept);
    else open.push(day);
  }
  if (!open.length) return targets;
  const goals = await goalService.getUserGoalsForRange(
    userId,
    open[0]!,
    open[open.length - 1]!,
    true
  );
  const sleepNeed = await achievementRepository.getSleepNeed(userId);
  for (const day of open) {
    const g = goals[day] as DayGoals | undefined;
    targets.set(day, {
      stepGoal: positive(g?.target_steps),
      proteinGoal: positive(g?.protein),
      waterGoalMl: positive(g?.water_goal_ml),
      sleepNeedHours: sleepNeed ?? achievementRules().sleep.defaultHours,
    });
  }
  return targets;
}

const dayMarks = (
  byDay: ReadonlyMap<string, AchievementEntry[]>
): Map<string, AchievementMark[]> =>
  new Map(
    [...byDay].map(([day, entries]) => [
      day,
      achievementDayMarks(entries, achievementRules()),
    ])
  );

const flatMarks = (
  marks: ReadonlyMap<string, readonly AchievementMark[]>
): DayMark[] =>
  [...marks].flatMap(([day, list]) => list.map((m) => ({ ...m, day })));

/** Refreshes the bests of days that earn nothing: the marks to beat. */
async function saveHistoryMarks(
  lock: PoolClient,
  userId: string,
  { from, to }: Stretch,
  startDay: string
): Promise<void> {
  const rows = await challengeRepository.getMemberEntries(userId, from, to);
  const marks = dayMarks(achievementEntriesByDay(rows));
  await achievementRepository.saveMarks(
    lock,
    userId,
    from,
    to,
    flatMarks(marks),
    startDay
  );
}

/** Reads, scores and saves every day of one stretch. */
async function scoreStretch(
  lock: PoolClient,
  userId: string,
  { from, to }: Stretch,
  stored: ReadonlyMap<string, XpDailyRow>,
  targets: ReadonlyMap<string, AchievementDayTargets>,
  startDay: string
): Promise<void> {
  const rows = await challengeRepository.getMemberEntries(userId, from, to);
  const steps = await challengeRepository.getMemberSteps(userId, from, to);
  const logged = await achievementRepository.getLoggedDays(userId, from, to);
  const waterRows = await measurementRepository.getWaterTotalsByDateRange(
    userId,
    from,
    to
  );
  const water = new Map(
    waterRows.map((r) => [String(r.entry_date), Number(r.total_ml) || 0])
  );

  const entries = achievementEntriesByDay(rows);
  const marks = dayMarks(entries);
  const bests = new Map(
    (await achievementRepository.getBestsBefore(lock, userId, from)).map(
      (m) => [achievementMarkId(m), m]
    )
  );
  const scored: Omit<XpDailyRow, 'quest_xp'>[] = [];
  for (const day of daysInRange(from, to)) {
    const version = stored.get(day)?.rules_version ?? ACHIEVEMENT_RULES_VERSION;
    const rules = achievementRules(version);
    const today = marks.get(day) ?? [];
    const records = achievementRecords(today, bests, rules);
    for (const m of today) {
      const id = achievementMarkId(m);
      const before = bests.get(id);
      bests.set(id, {
        ...m,
        value: !before
          ? m.value
          : m.kind === 'pace'
            ? Math.min(before.value, m.value)
            : Math.max(before.value, m.value),
        attempts: (before?.attempts ?? 0) + m.attempts,
      });
    }
    const loggedDay = logged.get(day);
    const dayTargets = targets.get(day);
    if (!dayTargets) continue;
    const score = scoreAchievementDay(
      {
        workouts: achievementWorkouts(entries.get(day) ?? [], rules),
        records,
        steps: steps[day] ?? 0,
        foodLogged: loggedDay?.food ?? false,
        proteinG: loggedDay?.protein ?? 0,
        waterMl: water.get(day) ?? 0,
        sleepSeconds: loggedDay?.sleepSeconds ?? 0,
        routine: loggedDay?.routine ?? false,
        mood: loggedDay?.mood ?? false,
        mindfulness: loggedDay?.mindfulness ?? false,
      },
      dayTargets,
      rules
    );
    // A day with nothing on it has no row.
    if (!score.parts.length && score.facts.steps === 0) continue;
    scored.push({
      day,
      xp: score.xp,
      detail: {
        parts: score.parts,
        capped: score.capped,
        targets: dayTargets,
      },
      facts: score.facts,
      rules_version: version,
    });
  }
  await achievementRepository.saveMarks(
    lock,
    userId,
    from,
    to,
    flatMarks(marks),
    startDay
  );
  await achievementRepository.saveDays(lock, userId, from, to, scored);
}

const streakOf = (week: XpWeeklyRow | undefined): AchievementStreak =>
  week
    ? {
        weeks: week.streak_weeks,
        passes: week.streak_passes,
        towardsPass: week.streak_towards_pass,
      }
    : NO_ACHIEVEMENT_STREAK;

/**
 * Every week from the one holding `fromDay` (or the first not stored yet) to
 * the current one. Quest targets already stored stay as they were set.
 */
export function scoreWeeks(
  state: Pick<PersonState, 'weeks'>,
  facts: ReadonlyMap<string, AchievementDayFacts>,
  startDay: string,
  fromDay: string,
  today: string
): XpWeeklyRow[] {
  const all = new Map(state.weeks.map((w) => [w.week_start, w]));
  const firstWeek = weekStartOf(startDay);
  const current = weekStartOf(today);
  const lastStored = state.weeks[state.weeks.length - 1]?.week_start;
  const next = lastStored ? addDays(lastStored, 7) : firstWeek;
  let week = weekStartOf(fromDay);
  if (next < week) week = next;
  if (week < firstWeek) week = firstWeek;

  const out: XpWeeklyRow[] = [];
  for (; week <= current; week = addDays(week, 7)) {
    const stored = all.get(week);
    const version = stored?.rules_version ?? ACHIEVEMENT_RULES_VERSION;
    const rules = achievementRules(version);
    const quests =
      stored?.quests ??
      planAchievementWeek({
        weekStart: week,
        startDay,
        facts,
        previous: [...all.values()]
          .filter((w) => w.week_start < week)
          .sort((a, b) => (a.week_start < b.week_start ? 1 : -1))
          .map((w) => w.quests),
        rules,
      });
    const activeDays = daysInRange(week, addDays(week, 6)).filter(
      (d) => facts.get(d)?.active
    ).length;
    const streak = nextAchievementStreak(
      streakOf(all.get(addDays(week, -7))),
      activeDays,
      { open: week === current, partial: startDay > week },
      rules
    );
    const row: XpWeeklyRow = {
      week_start: week,
      quests: scoreAchievementQuests(week, quests, facts),
      active_days: activeDays,
      streak_weeks: streak.weeks,
      streak_passes: streak.passes,
      streak_towards_pass: streak.towardsPass,
      used_pass: streak.usedPass,
      rules_version: version,
    };
    all.set(week, row);
    out.push(row);
  }
  return out;
}

async function settlePerson(
  lock: PoolClient,
  profile: XpProfileRow,
  startDay: string,
  fromDay: string,
  today: string
): Promise<PersonResult> {
  const userId = profile.user_id;
  const state = await achievementRepository.getPersonState(
    lock,
    userId,
    startDay,
    ACHIEVEMENT_BADGE_SETTLE_HOURS
  );
  const facts = new Map(state.days.map((d) => [d.day, d.facts]));
  const weeks = scoreWeeks(state, facts, startDay, fromDay, today);
  const questXp: Record<string, number> = {};
  for (const { quests } of weeks)
    for (const q of quests)
      if (q.completedOn)
        questXp[q.completedOn] = (questXp[q.completedOn] ?? 0) + q.xp;

  const rescored = new Map(weeks.map((w) => [w.week_start, w]));
  const { earned, progress } = evaluateAchievementBadges({
    facts,
    quests: [
      ...state.weeks.filter((w) => !rescored.has(w.week_start)),
      ...weeks,
    ].map((w) => w.quests),
    challengesFinished: state.challengesFinished,
    racesFinished: state.racesFinished,
    rules: achievementRules(),
  });
  // An event stays open for late syncs; after that its badge is settled either way.
  const events = (
    await achievementRepository.getEvents(
      lock,
      addDays(today, -AWARD_EVENT_GRACE_DAYS),
      today
    )
  ).filter((e) => isAwardEventOpen(e, today));
  const openEvents = new Set(events.map((e) => awardEventBadgeId(e.id)));
  const reached: PersonResult['award'][number][] = events.flatMap((e) => {
    const { completedOn } = awardEventProgress(e, facts);
    return completedOn
      ? [
          {
            badge: awardEventBadgeId(e.id),
            tier: 1,
            earnedOn: completedOn,
            source: 'event',
            year: Number(e.ends.slice(0, 4)),
          },
        ]
      : [];
  });
  const id = (b: { badge: string; tier: number }) => `${b.badge}:${b.tier}`;
  const have = new Set(state.badges.map(id));
  const all: PersonResult['award'][number][] = [
    ...earned.map((b) => ({ ...b, source: 'live' as const, year: null })),
    ...reached,
  ];
  const qualifies = new Set(all.map(id));
  const award = all.filter((b) => !have.has(id(b)));
  if (
    profile.start_day === null &&
    profile.joined_before &&
    (await achievementRepository.loggedBefore(userId, profile.started_at))
  )
    award.push({
      badge: 'early_supporter',
      tier: 1,
      earnedOn: startDay,
      source: 'early_supporter',
      year: profile.signup_year,
    });
  return {
    startDay,
    weeks,
    questXp,
    award,
    remove: state.badges.filter(
      (b) =>
        (b.source === 'live' || openEvents.has(b.badge)) &&
        b.settling &&
        !qualifies.has(id(b))
    ),
    badgeProgress: progress,
    rescoredFrom: profile.rescore_from,
    rescoreReason: profile.rescore_reason,
  };
}

/**
 * Scores the changed days of one person, then their weeks, badges and total.
 * Days before their start day earn nothing and only refresh the bests; days
 * that have not begun for them wait in the queue until they do. Goals are
 * read before the lock, so the lock's connection is the only one held from
 * its pool.
 */
export async function scorePerson(
  userId: string,
  changed: readonly string[]
): Promise<{ today: string; timezone: string } | null> {
  const profile = await achievementRepository.ensureProfile(userId);
  if (!profile) return null;
  const timezone = await personTimezone(userId);
  const today = todayInZone(timezone);
  const startDay =
    profile.start_day ?? instantToDay(profile.started_at, timezone);
  const first = profile.start_day === null;

  const live = new Set(changed.filter((d) => d >= startDay && d <= today));
  const again = first ? startDay : profile.rescore_from;
  if (again)
    for (const d of daysInRange(again > startDay ? again : startDay, today))
      live.add(d);
  const days = [...live].sort();

  let history: Stretch[];
  if (first) {
    history = [];
    const oldest = await achievementRepository.firstEntryDay(userId);
    const before = addDays(startDay, -1);
    for (
      let from = oldest;
      from !== null && from <= before;
      from = addDays(from, HISTORY_STRETCH_DAYS)
    ) {
      const to = addDays(from, HISTORY_STRETCH_DAYS - 1);
      history.push({ from, to: to < before ? to : before });
    }
  } else {
    history = dayStretches(changed.filter((d) => d < startDay));
  }

  const plan: {
    stretch: Stretch;
    stored: Map<string, XpDailyRow>;
    targets: Map<string, AchievementDayTargets>;
  }[] = [];
  for (const stretch of dayStretches(days)) {
    const stored = new Map(
      (
        await achievementRepository.getDays(userId, stretch.from, stretch.to)
      ).map((r) => [r.day, r])
    );
    plan.push({
      stretch,
      stored,
      targets: await targetsFor(userId, stretch, stored, today),
    });
  }

  await achievementRepository.withPersonLock(userId, async (lock) => {
    for (const stretch of history)
      await saveHistoryMarks(lock, userId, stretch, startDay);
    for (const { stretch, stored, targets } of plan)
      await scoreStretch(lock, userId, stretch, stored, targets, startDay);
    await achievementRepository.savePerson(
      lock,
      userId,
      await settlePerson(lock, profile, startDay, days[0] ?? today, today)
    );
  });
  return { today, timezone };
}

/** Scores the people waiting in the queue. Returns how many were scored. */
export async function processXpQueue(
  quietSeconds: number = QUIET_SECONDS
): Promise<number> {
  if (!(await achievementsEnabled())) return 0;
  await achievementRepository.enqueuePending();
  const until = Date.now() + TICK_BUDGET_MS;
  let done = 0;
  while (Date.now() < until && !isShuttingDown()) {
    const people = await achievementRepository.takeDays(
      PEOPLE_PER_TAKE,
      quietSeconds,
      LEASE_SECONDS
    );
    if (!people.length) break;
    for (const [i, person] of people.entries()) {
      if (isShuttingDown()) {
        await achievementRepository.releaseDays(
          people.slice(i).flatMap((p) => p.ids)
        );
        break;
      }
      try {
        const scored = await scorePerson(person.userId, person.days);
        const held = scored
          ? await achievementRepository.holdDaysAhead(
              person.ids,
              scored.today,
              scored.timezone
            )
          : new Set<string>();
        await achievementRepository.ackDays(
          person.ids.filter((id) => !held.has(id))
        );
        done += 1;
      } catch (error) {
        // The claim runs out and the days come back, so a person whose data
        // cannot be scored is tried again without holding up the rest.
        log('error', '[ACHIEVEMENTS] Scoring a person failed:', error);
      }
    }
  }
  return done;
}

export async function queueRecentDays(): Promise<void> {
  if (!(await achievementsEnabled())) return;
  await achievementRepository.enqueueRecentDays(CATCH_UP_DAYS);
}

// ---------------------------------------------------------------------------
// What the person sees
// ---------------------------------------------------------------------------

const toDay = (row: XpDailyRow): AchievementDay => ({
  day: row.day,
  xp: row.xp,
  quest_xp: row.quest_xp,
  capped: row.detail.capped,
  parts: row.detail.parts,
});

export async function getOverview(
  userId: string
): Promise<AchievementsOverview> {
  const today = todayInZone(await personTimezone(userId));
  const weekStart = weekStartOf(today);
  const o = await achievementRepository.getOverview(userId, today, weekStart);
  const totalXp = o.profile?.total_xp ?? 0;
  const week = o.weeks.find((w) => w.week_start === weekStart);
  const streak = streakOf(week ?? o.weeks[0]);
  return {
    start_day: o.profile?.start_day ?? null,
    total_xp: totalXp,
    level: achievementLevelForXp(totalXp),
    last_seen_level: o.profile?.last_seen_level ?? 1,
    today: o.today
      ? toDay(o.today)
      : { day: today, xp: 0, quest_xp: 0, capped: false, parts: [] },
    week: {
      week_start: weekStart,
      active_days: week?.active_days ?? 0,
      active_on: o.activeOn,
      quests: week?.quests ?? [],
    },
    streak: { weeks: streak.weeks, passes: streak.passes },
    badges: o.badges,
    badge_progress: o.profile?.badge_progress ?? {},
    leaderboard: {
      joined: o.handle !== null,
      handle: o.handle,
      social_handle: o.socialHandle,
    },
  };
}

/** Ended events are listed for a year. */
const PAST_EVENT_DAYS = 365;

export async function getEvents(userId: string): Promise<AchievementEvents> {
  const today = todayInZone(await personTimezone(userId));
  const { events, days, earned } = await achievementRepository.getEventsFor(
    userId,
    addDays(today, -PAST_EVENT_DAYS),
    addDays(today, AWARD_EVENT_PREVIEW_DAYS)
  );
  const facts = new Map(days.map((d) => [d.day, d.facts]));
  const badges = new Map(earned.map((b) => [b.badge, b.earned_on]));
  const order = { running: 0, upcoming: 1, ended: 2 };
  return {
    events: events
      .map(({ active, ...event }) => ({
        ...event,
        active,
        state: awardEventState(event, today),
        progress: awardEventProgress(event, facts).progress,
        earned_on: badges.get(awardEventBadgeId(event.id)) ?? null,
      }))
      // One that was called off is only shown to who has its badge.
      .filter((e) => e.active || e.earned_on !== null)
      .sort(
        (a, b) =>
          order[a.state] - order[b.state] ||
          (a.state === 'ended' ? -1 : 1) * a.ends.localeCompare(b.ends)
      )
      .map(({ active: _active, ...event }) => event),
  };
}

export async function getHistory(
  userId: string,
  from: string,
  to: string
): Promise<AchievementHistory> {
  if (daysBetween(from, to) >= ACHIEVEMENT_HISTORY_MAX_DAYS)
    throw new AchievementError(
      400,
      'RANGE_TOO_LONG',
      `At most ${ACHIEVEMENT_HISTORY_MAX_DAYS} days at a time.`
    );
  const rows = await achievementRepository.getDays(userId, from, to);
  return { days: rows.map(toDay) };
}

export async function markSeen(
  userId: string,
  { level, badges }: AchievementsSeenBody
): Promise<void> {
  let seen: number | null = null;
  if (level !== undefined) {
    // Never past the level they are on, or a real one would go unannounced.
    const today = todayInZone(await personTimezone(userId));
    const { profile } = await achievementRepository.getOverview(
      userId,
      today,
      weekStartOf(today)
    );
    seen = Math.min(level, achievementLevelForXp(profile?.total_xp ?? 0).level);
  }
  await achievementRepository.markSeen(userId, seen, badges ?? []);
}

export async function joinLeaderboard(
  userId: string,
  handle: string | undefined
): Promise<void> {
  if (handle) await assertAllowedHandle(handle);
  const result = await achievementRepository.joinLeaderboard(userId, handle);
  if (result === 'child')
    throw new AchievementError(
      403,
      'CHILD_ACCOUNT',
      'A child account cannot join the leaderboard.'
    );
  if (result === 'handle_required')
    throw new AchievementError(400, 'HANDLE_REQUIRED', 'Choose a handle.');
  if (result === 'taken')
    throw new AchievementError(409, 'HANDLE_TAKEN', 'That handle is taken.');
}

/** The same word list Social applies to a handle. */
async function assertAllowedHandle(handle: string): Promise<void> {
  try {
    await assertAllowedText(handle.replace(/_/g, ' '));
  } catch (error) {
    if (error instanceof SocialError)
      throw new AchievementError(400, 'HANDLE_NOT_ALLOWED', error.message);
    throw error;
  }
}

export const leaveLeaderboard = (userId: string): Promise<void> =>
  achievementRepository.leaveLeaderboard(userId);

export async function getLeaderboard(
  userId: string,
  period: AchievementLeaderboardPeriod
): Promise<AchievementLeaderboard> {
  const today = todayInZone(await personTimezone(userId));
  const from =
    period === 'week' ? weekStartOf(today) : `${today.slice(0, 7)}-01`;
  const to =
    period === 'week' ? addDays(from, 6) : addDays(addMonths(from, 1), -1);
  const rows = await achievementRepository.getLeaderboard(userId, from, to);
  if (!rows)
    throw new AchievementError(
      403,
      'NOT_ON_LEADERBOARD',
      'Join the leaderboard to see it.'
    );
  let rank = 0;
  let last: number | null = null;
  return {
    period,
    from,
    to,
    rows: rows.map((row, i) => {
      if (row.period_xp !== last) rank = i + 1;
      last = row.period_xp;
      const { level, stars } = achievementLevelForXp(row.total_xp);
      return {
        rank,
        handle: row.handle,
        level,
        stars,
        xp: row.period_xp,
        is_me: row.is_me,
      };
    }),
  };
}
