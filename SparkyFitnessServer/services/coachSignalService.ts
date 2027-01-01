import {
  addDays,
  classifyActivitySport,
  heartRateZoneFor,
  instantToDay,
  isPassiveEntry,
  isPlannedEntryRow,
  loggingStreak,
  loggingStreakWithTimeOff,
  type DayPause,
  localDateTimeToUtc,
  mainSleepEntry,
  type CoachDirection,
  type CoachCyclePhase,
  COACH_CYCLE_PHASES,
  type CoachSignalSnapshot,
} from '@workspace/shared';
import coachSignalRepository, {
  type RecentExerciseRow,
} from '../models/coachSignalRepository.js';
import compareRepository from '../models/compareRepository.js';
import engagementRepository from '../models/engagementRepository.js';
import reportRepository from '../models/reportRepository.js';
import sleepScienceRepository from '../models/sleepScienceRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import goalService from './goalService.js';
import heartRateZoneService from './heartRateZoneService.js';
import hydrationTotalsService from './hydrationTotalsService.js';
import reportService from './reportService.js';
import exerciseStatsService from './exerciseStatsService.js';
import { getTimeOffStateOrNone } from './trainingBreakService.js';
import { getTrainingReview } from './trainingReviewService.js';
import cycleService from './cycleService.js';
import habitRepository from '../models/habitRepository.js';
import moodRepository from '../models/moodRepository.js';
import { log } from '../config/logging.js';

/** How far back workouts are read: enough for "within 48 hours". */
const EXERCISE_LOOKBACK_DAYS = 3;
const HARD_EFFORT = 7;
const HARD_ZONE = 4;
/** Goal streaks start with a short window so normal check-ins make one query,
 * then step back in wider chunks only while a streak stays open, up to 1 year. */
const GOAL_STREAK_INITIAL_CHUNK_DAYS = 14;
const GOAL_STREAK_MAX_CHUNK_DAYS = 90;
const MAX_GOAL_STREAK_DAYS = 366;
/** Today's mood is compared with the check-ins of this many days before it,
 * and only once enough of those days have one. */
const MOOD_BASELINE_DAYS = 14;
const MIN_MOOD_BASELINE_DAYS = 3;
const SYMPTOM_WINDOW_DAYS = 7;

function percentOf(total: unknown, goal: unknown): number | null {
  const goalValue = Number(goal);
  if (!Number.isFinite(goalValue) || goalValue <= 0) return null;
  const totalValue = Number(total);
  return Math.round(
    ((Number.isFinite(totalValue) ? totalValue : 0) / goalValue) * 100
  );
}

function hoursBetween(from: Date, to: Date): number {
  return Math.max(
    0,
    Math.round(((to.getTime() - from.getTime()) / 3_600_000) * 10) / 10
  );
}

function sameDayInstant(
  value: Date | string | null | undefined,
  entryDate: string,
  zone: string
): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return instantToDay(date, zone) === entryDate ? date : null;
}

/** When a diary workout happened, in the zone it was recorded in. Uses the
 * explicit `entry_time` when present; otherwise prefers a recorded same-day
 * timestamp (first set, session finish, or entry creation) before guessing
 * noon for timeless backfilled rows. */
function startOf(row: RecentExerciseRow, tz: string): Date {
  const zone = row.record_timezone ?? tz;
  if (row.entry_time) {
    return localDateTimeToUtc(
      `${row.entry_date}T${row.entry_time.slice(0, 5)}`,
      zone
    );
  }
  const recorded =
    sameDayInstant(row.first_set_at, row.entry_date, zone) ??
    sameDayInstant(row.session_finished_at, row.entry_date, zone) ??
    sameDayInstant(row.created_at, row.entry_date, zone);
  if (recorded) return recorded;
  return localDateTimeToUtc(`${row.entry_date}T12:00`, zone);
}

async function nutritionAndGoals(
  userId: string,
  today: string
): Promise<CoachSignalSnapshot> {
  const [rows, goalsByDay, water] = await Promise.all([
    reportRepository.getNutritionData(userId, today, today, []),
    goalService.getUserGoalsForRange(userId, today, today, true),
    hydrationTotalsService.resolveWaterTotalsForDate(userId, userId, today),
  ]);
  const totals = (rows as Record<string, unknown>[])[0] ?? {};
  const goals =
    (goalsByDay as Record<string, Record<string, unknown>>)[today] ?? {};
  return {
    calories_pct_of_goal: percentOf(totals.calories, goals.calories),
    protein_pct_of_goal: percentOf(totals.protein, goals.protein),
    carbs_pct_of_goal: percentOf(totals.carbs, goals.carbs),
    fiber_pct_of_goal: percentOf(totals.dietary_fiber, goals.dietary_fiber),
    water_pct_of_goal: percentOf(water.water_ml, goals.water_goal_ml),
  };
}

export interface WorkoutDescription {
  sport: ReturnType<typeof classifyActivitySport>['sport'];
  isStrength: boolean;
  hard: boolean;
  start: Date;
}

/** What kind of workout a diary row is, how hard it was and when it began. */
export function describeWorkout(
  row: RecentExerciseRow,
  tz: string,
  zoneFloors: readonly number[]
): WorkoutDescription {
  const sport = classifyActivitySport({
    exerciseName: row.exercise_name,
    category: row.category,
    notes: row.notes,
    providerName: row.provider_name,
    detailData: row.detail_data,
    exerciseSourceId: row.exercise_source_id,
  }).sport;
  const hard =
    (row.workout_effort ?? 0) >= HARD_EFFORT ||
    (row.avg_heart_rate !== null &&
      heartRateZoneFor(row.avg_heart_rate, zoneFloors) >= HARD_ZONE);
  return {
    sport,
    isStrength: sport === 'strength',
    hard,
    start: startOf(row, tz),
  };
}

/** Whether a recent exercise row is a prefilled workout-plan entry that nobody
 * has started yet (never counts as completed work for coach signals). */
function isUnstartedPlanRow(row: RecentExerciseRow): boolean {
  return isPlannedEntryRow({
    source: row.source ?? null,
    edited: row.edited ?? false,
    sets: row.sets ?? null,
    session: row.session ?? null,
  });
}

async function workoutSignals(
  userId: string,
  tz: string,
  today: string,
  now: Date
): Promise<CoachSignalSnapshot> {
  const [rows, zones] = await Promise.all([
    coachSignalRepository.getRecentExerciseSessions(
      userId,
      addDays(today, -EXERCISE_LOOKBACK_DAYS),
      // Include tomorrow's calendar date for workouts recorded in a forward
      // timezone whose UTC instant is already in the past, while keeping
      // future prefilled plan weeks out of the bounded scan.
      addDays(today, 1)
    ),
    heartRateZoneService.resolveZonesForUser(userId),
  ]);
  let lastStrength: Date | null = null;
  let lastHardCardio: Date | null = null;
  for (const row of rows) {
    if (
      isPassiveEntry({
        name: row.exercise_name,
        durationMinutes: row.duration_minutes,
      }) ||
      isUnstartedPlanRow(row)
    ) {
      continue;
    }
    const workout = describeWorkout(row, tz, zones.floors);
    if (workout.start.getTime() > now.getTime()) continue;
    if (workout.isStrength) {
      if (!lastStrength || workout.start > lastStrength) {
        lastStrength = workout.start;
      }
    } else if (workout.sport !== 'other' && workout.hard) {
      if (!lastHardCardio || workout.start > lastHardCardio) {
        lastHardCardio = workout.start;
      }
    }
  }
  return {
    hours_since_strength: lastStrength ? hoursBetween(lastStrength, now) : null,
    hours_since_hard_cardio: lastHardCardio
      ? hoursBetween(lastHardCardio, now)
      : null,
  };
}

interface SleepHistoryNight {
  entry_date?: string | null;
  duration_in_seconds?: number | string | null;
  bedtime?: string | Date | null;
  wake_time?: string | Date | null;
  timeAsleepHours?: unknown;
  sleepDurationHours?: unknown;
}

/** Shortest record that counts as a night rather than a nap. */
const MIN_MAIN_SLEEP_HOURS = 3;

const isNight = (hours: number) => hours >= MIN_MAIN_SLEEP_HOURS;

/** Hours asleep per night, newest first, from the night that ended today
 * back: one value per wake-up day (its main sleep, never a nap), and none at
 * all when last night is not recorded yet, so an older night is never read
 * as last night. Days are taken from the wake-up time in the person's zone,
 * because sources date a night differently (a manual entry by its bedtime). */
export function nightlySleepHours(
  history: readonly SleepHistoryNight[],
  today: string,
  tz: string
): number[] {
  const isUpToToday = (day: string) => day <= today;
  const byDay = new Map<string, SleepHistoryNight[]>();
  for (const night of history) {
    const wake = night.wake_time ? new Date(night.wake_time) : null;
    const day =
      wake && !Number.isNaN(wake.getTime())
        ? instantToDay(wake, tz)
        : night.entry_date?.slice(0, 10);
    if (!day) continue;
    byDay.set(day, [...(byDay.get(day) ?? []), night]);
  }
  // A record dated after today (a manual entry) is not a night yet.
  const days = [...byDay.keys()].filter(isUpToToday).sort().reverse();
  if (days[0] !== today) return [];
  // A short record alone (an afternoon nap) is not last night yet.
  const todayMain = mainSleepEntry(byDay.get(today) ?? []);
  const todayHours = Number(
    todayMain?.timeAsleepHours ?? todayMain?.sleepDurationHours
  );
  if (!(todayHours >= MIN_MAIN_SLEEP_HOURS)) return [];
  return days
    .map((day) => {
      const main = mainSleepEntry(byDay.get(day) ?? []);
      return Number(main?.timeAsleepHours ?? main?.sleepDurationHours);
    })
    .filter(isNight);
}

async function sleepAndLoad(
  userId: string,
  tz: string,
  today: string
): Promise<CoachSignalSnapshot> {
  const [history, load] = await Promise.all([
    sleepScienceRepository.getSleepHistory(userId, 8, tz),
    reportService.getTrainingLoad(userId, userId),
  ]);
  // Last night against the nights before it.
  const hours = nightlySleepHours(history as SleepHistoryNight[], today, tz);
  let sleepDiff: number | null = null;
  if (hours.length >= 4) {
    const [last, ...before] = hours;
    const average =
      before.reduce((sum, value) => sum + value, 0) / before.length;
    sleepDiff = Math.round(((last ?? 0) - average) * 60);
  }
  return {
    sleep_minutes_vs_avg: sleepDiff,
    training_load_ratio:
      load.ratio === null ? null : Math.round(load.ratio * 100) / 100,
  };
}

function goalDirection(
  mode: string | null | undefined,
  weeklyChangeKg: number | null | undefined
): 'down' | 'up' | null {
  if (mode === 'cut' || mode === 'high_cut') return 'down';
  if (mode === 'lean_bulk' || mode === 'bulk') return 'up';
  if (mode === 'weekly' && weeklyChangeKg) {
    return weeklyChangeKg < 0 ? 'down' : 'up';
  }
  return null;
}

async function weightSignal(userId: string): Promise<CoachSignalSnapshot> {
  const [weights, prefs] = await Promise.all([
    engagementRepository.getRecentWeights(userId, 7),
    preferenceRepository.getUserPreferences(userId),
  ]);
  const wanted = goalDirection(
    prefs?.goal_mode,
    Number(prefs?.goal_mode_weekly_change_kg) || 0
  );
  const values = (weights as { weight: unknown }[])
    .map((row) => Number(row.weight))
    .filter(Number.isFinite);
  if (!wanted || values.length < 3) return { weight_trend_direction: null };
  // Newest first: change over the readings we have.
  const change = (values[0] ?? 0) - (values[values.length - 1] ?? 0);
  let direction: CoachDirection = 'flat';
  if (Math.abs(change) >= 0.3) {
    direction = change < 0 === (wanted === 'down') ? 'toward' : 'away';
  }
  return { weight_trend_direction: direction };
}

async function loggingSignals(
  userId: string,
  today: string,
  pauses: readonly DayPause[]
): Promise<CoachSignalSnapshot> {
  const rows = (await engagementRepository.getLoggedDates(userId)) as {
    entry_date: string | Date;
  }[];
  const days = rows
    .map((row) =>
      typeof row.entry_date === 'string'
        ? row.entry_date.slice(0, 10)
        : instantToDay(row.entry_date, 'UTC')
    )
    .filter((day) => day <= today);
  const newest = days[0];
  let since: number | null = null;
  if (newest) {
    since = Math.max(
      0,
      Math.round(
        (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${newest}T00:00:00Z`)) /
          86_400_000
      )
    );
  }
  return {
    days_since_last_log: since,
    logging_streak_days: loggingStreakWithTimeOff(days, today, pauses).days,
  };
}

/** What a check-in needs beyond the always-computed numbers, so a signal
 * only some coaches read is not worked out for everyone. */
export interface CoachSignalOptions {
  /** The day of the previous check-in; PRs set since then are counted. */
  prSinceDay?: string | null;
  focusHabitId?: string | null;
  includeCycle?: boolean;
  includeStalls?: boolean;
  includeGoalStreaks?: boolean;
  includeSteps?: boolean;
  includeMoodTrend?: boolean;
  includeSymptoms?: boolean;
}

async function personalRecordSignal(
  userId: string,
  sinceDay: string
): Promise<CoachSignalSnapshot> {
  const matrix = await exerciseStatsService.getPersonalRecordMatrix(userId);
  const count = [
    ...matrix.cardioPRs.map((item) => item.achievedAt),
    ...matrix.strength1RMs.map((item) => item.achievedAt),
  ].filter((day) => day.slice(0, 10) >= sinceDay).length;
  return { new_prs_since_last_checkin: count };
}

async function goalStreakSignals(
  userId: string,
  today: string
): Promise<CoachSignalSnapshot> {
  let protein = 0;
  let calories = 0;
  let proteinOpen = true;
  let caloriesOpen = true;
  let chunkEnd = addDays(today, -1);
  let chunkSize = GOAL_STREAK_INITIAL_CHUNK_DAYS;
  let checkedDays = 0;

  while ((proteinOpen || caloriesOpen) && checkedDays < MAX_GOAL_STREAK_DAYS) {
    const span = Math.min(chunkSize, MAX_GOAL_STREAK_DAYS - checkedDays);
    const from = addDays(chunkEnd, -(span - 1));
    const rows = await reportRepository.getNutritionData(
      userId,
      from,
      chunkEnd,
      []
    );
    const byDay = new Map(
      (rows as { date: string; protein?: unknown; calories?: unknown }[]).map(
        (row) => [row.date, row]
      )
    );
    // Only resolve adjusted goals for the contiguous logged tail ending at
    // chunkEnd; the first missing day ends both streaks.
    let contiguousFrom: string | null = null;
    for (let day = chunkEnd; day >= from; day = addDays(day, -1)) {
      if (!byDay.has(day)) break;
      contiguousFrom = day;
    }
    if (!contiguousFrom) break;

    const goals = await goalService.getUserGoalsForRange(
      userId,
      contiguousFrom,
      chunkEnd,
      true
    );
    const goalFor = goals as Record<string, Record<string, unknown>>;
    for (let day = chunkEnd; day >= contiguousFrom; day = addDays(day, -1)) {
      const row = byDay.get(day);
      const goal = goalFor[day];
      const proteinPct = percentOf(row?.protein, goal?.protein);
      const caloriePct = percentOf(row?.calories, goal?.calories);
      if (proteinOpen) {
        if (proteinPct !== null && proteinPct >= 100) protein += 1;
        else proteinOpen = false;
      }
      if (caloriesOpen) {
        if (caloriePct !== null && caloriePct >= 90 && caloriePct <= 110) {
          calories += 1;
        } else caloriesOpen = false;
      }
      if (!proteinOpen && !caloriesOpen) break;
    }
    if (contiguousFrom > from) break;
    checkedDays += span;
    chunkEnd = addDays(from, -1);
    chunkSize = Math.min(chunkSize * 2, GOAL_STREAK_MAX_CHUNK_DAYS);
  }

  return {
    protein_goal_hit_streak_days: protein,
    calorie_goal_hit_streak_days: calories,
  };
}

async function stallSignal(userId: string): Promise<CoachSignalSnapshot> {
  const review = await getTrainingReview(userId);
  return { stalled_lifts: review.enoughData ? review.stalls.length : null };
}

async function moodSignal(
  userId: string,
  today: string
): Promise<CoachSignalSnapshot> {
  const rows = await moodRepository.getCheckinsForDate(userId, today);
  return { mood_checkin_today: rows.length > 0 ? 1 : 0 };
}

/** Null until steps are recorded today: a phone that has not synced yet is not
 * a day without walking. */
async function stepsSignal(
  userId: string,
  today: string
): Promise<CoachSignalSnapshot> {
  const [steps, goalsByDay] = await Promise.all([
    coachSignalRepository.getStepsForDay(userId, today),
    goalService.getUserGoalsForRange(userId, today, today, true),
  ]);
  const goals =
    (goalsByDay as Record<string, Record<string, unknown>>)[today] ?? {};
  return {
    steps_pct_of_goal:
      steps === null ? null : percentOf(steps, goals.target_steps),
  };
}

/** Manual check-ins only, as in Compare: Garmin's derived mood is inverted
 * stress, not how the person said they feel. */
async function moodTrendSignal(
  userId: string,
  today: string
): Promise<CoachSignalSnapshot> {
  const rows = await compareRepository.getManualMoodDays(
    userId,
    addDays(today, -MOOD_BASELINE_DAYS),
    today
  );
  let current: number | null = null;
  const before: number[] = [];
  for (const row of rows) {
    if (row.mood === null) continue;
    if (row.day === today) current = row.mood;
    else before.push(row.mood);
  }
  if (current === null || before.length < MIN_MOOD_BASELINE_DAYS) {
    return { mood_pct_of_avg: null };
  }
  const average = before.reduce((sum, value) => sum + value, 0) / before.length;
  return { mood_pct_of_avg: percentOf(current, average) };
}

async function symptomSignal(
  userId: string,
  today: string
): Promise<CoachSignalSnapshot> {
  return {
    symptom_days_last_7: await coachSignalRepository.countSymptomDays(
      userId,
      addDays(today, -(SYMPTOM_WINDOW_DAYS - 1)),
      today
    ),
  };
}

async function habitSignals(
  userId: string,
  habitId: string,
  today: string
): Promise<CoachSignalSnapshot> {
  const rows = (await habitRepository.getHabitHistory(
    userId,
    habitId,
    undefined,
    today
  )) as { value: string; entry_date: string | Date }[];
  const done = new Set(
    rows
      .filter((row) => String(row.value).toLowerCase() === 'true')
      .map((row) =>
        typeof row.entry_date === 'string'
          ? row.entry_date.slice(0, 10)
          : instantToDay(row.entry_date, 'UTC')
      )
  );
  const days = [...done].sort().reverse();
  return {
    focus_habit_done_today: done.has(today) ? 1 : 0,
    focus_habit_streak_days: loggingStreak(days, today),
  };
}

async function cycleSignal(
  userId: string,
  today: string
): Promise<CoachSignalSnapshot> {
  const overview = await cycleService.getOverview(userId, today);
  const phase = overview?.phase as string | undefined;
  const known = (COACH_CYCLE_PHASES as readonly string[]).includes(phase ?? '');
  return { cycle_phase: known ? (phase as CoachCyclePhase) : null };
}

/** One part of the snapshot failing leaves its signals null, so a rule that
 * needs them stays quiet instead of the whole check-in failing. */
async function settle(
  name: string,
  userId: string,
  part: Promise<CoachSignalSnapshot>
): Promise<CoachSignalSnapshot> {
  try {
    return await part;
  } catch (error) {
    log('warn', `Coach signals (${name}) failed for user ${userId}:`, error);
    return {};
  }
}

/** The numbers coach rules are checked against, worked out once per check-in. */
export async function getCoachSignals(
  userId: string,
  tz: string,
  now: Date = new Date(),
  options: CoachSignalOptions = {}
): Promise<CoachSignalSnapshot> {
  const today = instantToDay(now, tz);
  const timeOff = await getTimeOffStateOrNone(userId);
  const optional: Promise<CoachSignalSnapshot>[] = [
    settle('mood', userId, moodSignal(userId, today)),
  ];
  if (options.prSinceDay) {
    optional.push(
      settle('prs', userId, personalRecordSignal(userId, options.prSinceDay))
    );
  }
  if (options.includeGoalStreaks) {
    optional.push(settle('streaks', userId, goalStreakSignals(userId, today)));
  }
  // No push to train harder or easier during time off and the way back.
  if (options.includeStalls && !timeOff.quiet) {
    optional.push(settle('stalls', userId, stallSignal(userId)));
  }
  if (options.focusHabitId) {
    optional.push(
      settle('habit', userId, habitSignals(userId, options.focusHabitId, today))
    );
  }
  if (options.includeCycle) {
    optional.push(settle('cycle', userId, cycleSignal(userId, today)));
  }
  if (options.includeSteps) {
    optional.push(settle('steps', userId, stepsSignal(userId, today)));
  }
  if (options.includeMoodTrend) {
    optional.push(settle('mood trend', userId, moodTrendSignal(userId, today)));
  }
  if (options.includeSymptoms) {
    optional.push(settle('symptoms', userId, symptomSignal(userId, today)));
  }
  const parts = await Promise.all([
    ...optional,
    settle('nutrition', userId, nutritionAndGoals(userId, today)),
    settle('workouts', userId, workoutSignals(userId, tz, today, now)),
    settle('sleep', userId, sleepAndLoad(userId, tz, today)),
    settle('weight', userId, weightSignal(userId)),
    settle('logging', userId, loggingSignals(userId, today, timeOff.pauses)),
  ]);
  const signals = Object.assign({}, ...parts) as CoachSignalSnapshot;
  return timeOff.quiet ? { ...signals, training_load_ratio: null } : signals;
}

export default { getCoachSignals };
