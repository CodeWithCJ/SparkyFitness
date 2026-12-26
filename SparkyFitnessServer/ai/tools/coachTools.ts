import { tool } from 'ai';
import {
  addDays,
  kgInUnit,
  todayInZone,
  ENERGY_DENSITY_KCAL_PER_KG,
  chatScoreToMoodValue,
} from '@workspace/shared';
import type { CalorieTargetReview } from '@workspace/shared';
import { log } from '../../config/logging.js';
import calorieTargetReviewService from '../../services/calorieTargetReviewService.js';
import goalService from '../../services/goalService.js';
import syncedDataService from '../../services/syncedDataService.js';
import preferenceService from '../../services/preferenceService.js';
import coachRepository from '../../models/coachRepository.js';
import reportRepository from '../../models/reportRepository.js';
import symptomRepository from '../../models/symptomRepository.js';
import { ERRORS, formatZodError } from './errors.js';
import { normalizeDayKeywords } from './dates.js';
import { toolDateRangeError } from './schemas/common.js';
import { getResolvedExerciseCaloriesTotal } from '../../services/exerciseCalorieRangeService.js';
import { dayString, formatSuccess, localDateTime } from './formatting.js';
import {
  GetHealthSummarySchema,
  AnalyzeTrendsSchema,
  Get30DayTrendsSchema,
  DetectPatternsSchema,
  GenerateCoachingPlanSchema,
  ReviewCalorieTargetSchema,
} from './schemas/coach.js';
import { actorUserIdFor } from '../../db/poolManager.js';

// Trend math and pattern classification ported from MCP's coachService; the
// SQL lives in models/coachRepository.ts.

/**
 * Inclusive start of the 30-day window `get30DayExerciseAggregates` uses.
 *
 * That query bounds on `entry_date > (end - INTERVAL '30 days') AND entry_date <= end`,
 * i.e. 30 days ending on `end`, so the first included day is `end - 29`.
 */
function thirtyDayWindowStart(end: string): string {
  return addDays(end, -29);
}

function roundedOrNull(value: string | number | null | undefined) {
  return value === null || value === undefined
    ? null
    : Number(Number(value).toFixed(1));
}

async function getHealthSummary(
  userId: string,
  startDate: string,
  endDate?: string
): Promise<Record<string, unknown>> {
  const end = endDate || startDate;

  const nutrition = await coachRepository.getNutritionAggregates(
    userId,
    startDate,
    end
  );
  // The same per-day rows sparky_get_nutrition_summary reports, so the daily
  // averages here multiply back to that tool's totals for the same range.
  const nutritionDays = await reportRepository.getDailyNutritionTotalsRange(
    userId,
    startDate,
    end
  );
  // Synced caffeine on its own is not a logged day, and would lower the averages.
  const daysLogged = nutritionDays.filter(
    (day: Record<string, unknown>) => !day.is_standalone_caffeine_only
  ).length;
  const sumOf = (key: string) =>
    nutritionDays.reduce(
      (sum: number, day: Record<string, unknown>) =>
        sum + (Number(day[key]) || 0),
      0
    );
  const dailyAverage = (key: string) =>
    daysLogged > 0 ? sumOf(key) / daysLogged : 0;
  const exercise = await coachRepository.getExerciseAggregates(
    userId,
    startDate,
    end
  );
  const weight = await coachRepository.getLatestWeightInRange(
    userId,
    startDate,
    end
  );
  const water = await coachRepository.getWaterIntakeTotal(
    userId,
    startDate,
    end
  );
  // A failure confined to the heart vitals read leaves those values null
  // instead of withholding the rest of the summary.
  const heart = await coachRepository
    .getHeartVitalsInRange(userId, startDate, end)
    .catch((error: unknown) => {
      log('warn', '[Coach Tool] getHealthSummary heart vitals failed:', error);
      return {
        avg_resting_heart_rate: null,
        avg_hrv: null,
        avg_workout_heart_rate: null,
      };
    });
  // Resolved rather than summed: a device "Active Calories" row already contains the
  // logged workouts beside it, so SUM(calories_burned) overstates the period.
  const resolvedBurned = await getResolvedExerciseCaloriesTotal(
    userId,
    startDate,
    end
  );

  return {
    period: { start_date: startDate, end_date: end },
    nutrition: {
      total_calories: Math.round(sumOf('calories')),
      days_logged: daysLogged,
      avg_daily_calories: Math.round(dailyAverage('calories')),
      avg_daily_protein: Number(dailyAverage('protein').toFixed(1)),
      avg_daily_carbs: Number(dailyAverage('carbs').toFixed(1)),
      avg_daily_fat: Number(dailyAverage('fat').toFixed(1)),
      entry_count: Number(nutrition.entry_count),
    },
    fitness: {
      total_calories_burned: resolvedBurned,
      workout_count: exercise.workout_count,
    },
    vitals: {
      latest_weight: weight
        ? { weight: Number(weight.weight), date: dayString(weight.entry_date) }
        : null,
      avg_resting_heart_rate: roundedOrNull(heart.avg_resting_heart_rate),
      avg_hrv_ms: roundedOrNull(heart.avg_hrv),
      avg_workout_heart_rate: roundedOrNull(heart.avg_workout_heart_rate),
    },
    hydration: {
      total_water_ml: Number(water.total_water),
    },
  };
}

async function analyzeTrends(userId: string, tz: string, days: number) {
  const today = todayInZone(tz);
  const weightRows = await coachRepository.getWeightSeries(userId, days, today);
  const calorieRows = await coachRepository.getDailyCalorieSeries(
    userId,
    days,
    today
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const weights = weightRows.map((r: any) => ({
    date: dayString(r.entry_date),
    weight: Number(r.weight),
    ...(r.source ? { source: r.source } : {}),
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const calories = calorieRows.map((r: any) => ({
    date: dayString(r.entry_date),
    calories: Number(r.daily_calories),
  }));

  let weightTrend:
    'increasing' | 'decreasing' | 'stable' | 'insufficient_data' =
    'insufficient_data';
  if (weights.length >= 2) {
    const first = weights[0].weight;
    const last = weights[weights.length - 1].weight;
    const diff = last - first;
    if (Math.abs(diff) < 0.5) {
      weightTrend = 'stable';
    } else if (diff > 0) {
      weightTrend = 'increasing';
    } else {
      weightTrend = 'decreasing';
    }
  }

  const avgCalories =
    calories.length > 0
      ? Number(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (
            calories.reduce((sum: number, c: any) => sum + c.calories, 0) /
            calories.length
          ).toFixed(0)
        )
      : 0;

  return {
    period_days: days,
    weight: {
      trend: weightTrend,
      data_points: weights.length,
      entries: weights,
    },
    calories: {
      average_daily: avgCalories,
      data_points: calories.length,
      entries: calories,
    },
  };
}

async function get30DayTrends(
  userId: string,
  tz: string,
  endDate?: string
): Promise<Record<string, unknown>> {
  const today = todayInZone(tz);
  const end = endDate || today;

  const food = await coachRepository.get30DayFoodAggregates(userId, end);
  const exercise = await coachRepository.get30DayExerciseAggregates(
    userId,
    end
  );
  const mood = await coachRepository.get30DayMoodAggregates(userId, end);
  const sleep = await coachRepository.get30DaySleepAggregates(userId, end);
  const weightRows = await coachRepository.get30DayWeightSeries(userId, end);
  // Same resolution as the health summary; the 30-day window starts the day after
  // `end - 30 days`, matching get30DayExerciseAggregates' own bounds.
  const start = thirtyDayWindowStart(end);
  const resolvedBurned = await getResolvedExerciseCaloriesTotal(
    userId,
    start,
    end
  );

  const symptomEntries = await symptomRepository.listSymptomEntries(userId, {
    fromDate: start,
    toDate: end,
  });

  // Adherence and sync are extras: a failure there leaves them null instead of
  // failing the whole tool.
  const [adherence, syncedSources] = await Promise.all([
    getGoalAdherence(userId, start, end, today).catch((error) => {
      log('warn', '[Coach Tool] get30DayTrends adherence failed:', error);
      return null;
    }),
    syncedDataService.getSyncedSources(userId).catch((error) => {
      log('warn', '[Coach Tool] get30DayTrends sync failed:', error);
      return null;
    }),
  ]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const weights = weightRows.map((r: any) => ({
    date: dayString(r.entry_date),
    weight: Number(r.weight),
    ...(r.source ? { source: r.source } : {}),
  }));

  return {
    period: { end_date: end, days: 30 },
    food: {
      days_logged: food.days_logged,
      avg_daily_calories: Number(Number(food.avg_daily_calories).toFixed(0)),
      avg_daily_protein: Number(Number(food.avg_daily_protein).toFixed(1)),
    },
    adherence,
    exercise: {
      total_workouts: exercise.total_workouts,
      active_days: exercise.active_days,
      total_calories_burned: resolvedBurned,
    },
    mood: {
      entries: mood.entries,
      // On the 1-10 scale these tools speak, keeping the decimal because this
      // is an average rather than a score someone picked. Deliberately not
      // `moodValueToChatScore`, which floors at 1: the repository coalesces to
      // 0 for "no entries", and turning that into a 1 would invent a mood.
      avg_mood: Number((Number(mood.avg_mood) / 10).toFixed(1)),
    },
    sleep: {
      entries: sleep.entries,
      avg_duration_hours: Number(
        (Number(sleep.avg_duration_seconds) / 3600).toFixed(1)
      ),
      avg_sleep_score: Number(Number(sleep.avg_sleep_score).toFixed(0)),
    },
    symptoms: {
      entries_logged: symptomEntries.length,
      symptom_days: new Set(symptomEntries.map((e) => e.entry_date)).size,
      episodes: symptomEntries.filter(
        (e) => e.started_at !== null && e.started_at !== undefined
      ).length,
    },
    biometrics: {
      weight_entries: weights.length,
      weights,
    },
    // The latest change to a row from each synced source (a sync, or an edit
    // of a synced row). Check-in values are not counted here; each weight names
    // its own source when one is recorded.
    sync:
      syncedSources === null
        ? null
        : syncedSources.map((row) => ({
            source: row.source,
            last_written: localDateTime(row.lastWrittenAt, tz),
          })),
  };
}

const CALORIE_GOAL_TOLERANCE_PCT = 10;

type DayGoals = { calories?: unknown; protein?: unknown } | undefined;

function positiveGoal(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Days with food logged, each against that day's own calorie and protein goal
 * as the diary shows it (sparky_get_goal_snapshot). The rows are the ones
 * sparky_get_nutrition_summary reads. Today and later days are left out (not
 * finished), and so are days with no food entry (supplements only) or zero
 * calories. A day counts for a nutrient only when it has a positive goal.
 */
function goalAdherence(
  nutritionDays: Array<Record<string, unknown>>,
  goalsByDate: Record<string, DayGoals>,
  end: string,
  today: string
) {
  const calories = { compared: 0, within: 0 };
  const protein = { compared: 0, met: 0 };
  for (const day of nutritionDays) {
    const date = dayString(day.entry_date);
    if (date >= today) continue;
    // Supplement-only days carry calories but no food entry.
    if (!(Number(day.food_entry_count) > 0)) continue;
    const eaten = Number(day.calories) || 0;
    if (eaten <= 0) continue;
    const calorieGoal = positiveGoal(goalsByDate[date]?.calories);
    if (calorieGoal !== null) {
      calories.compared += 1;
      // Serving-scaled totals carry float noise (2002 * 10% vs 1801.8), so
      // allow a hair over the boundary rather than lose an exact 10% day.
      if (
        Math.abs(eaten - calorieGoal) * 100 <=
        calorieGoal * CALORIE_GOAL_TOLERANCE_PCT + 1e-6
      ) {
        calories.within += 1;
      }
    }
    const proteinGoal = positiveGoal(goalsByDate[date]?.protein);
    if (proteinGoal !== null) {
      protein.compared += 1;
      // Same float slack as calories.
      if ((Number(day.protein) || 0) >= proteinGoal - 1e-6) protein.met += 1;
    }
  }
  const calorieGoal = positiveGoal(goalsByDate[end]?.calories);
  const proteinGoal = positiveGoal(goalsByDate[end]?.protein);
  return {
    calories: {
      goal: calorieGoal === null ? null : Math.round(calorieGoal),
      days_compared: calories.compared,
      days_within_10pct: calories.within,
    },
    protein: {
      goal: proteinGoal === null ? null : Math.round(proteinGoal),
      days_compared: protein.compared,
      days_met: protein.met,
    },
  };
}

async function getGoalAdherence(
  userId: string,
  start: string,
  end: string,
  today: string
) {
  const [nutritionDays, goalsByDate] = await Promise.all([
    reportRepository.getDailyNutritionTotalsRange(userId, start, end),
    goalService.getUserGoalsForRange(userId, start, end, true) as Promise<
      Record<string, DayGoals>
    >,
  ]);
  return goalAdherence(nutritionDays, goalsByDate, end, today);
}

async function detectPatterns(
  userId: string,
  tz: string,
  days: number
): Promise<Record<string, unknown>> {
  const data = await coachRepository.getDailyCorrelationRows(
    userId,
    days,
    todayInZone(tz)
  );
  const patterns: string[] = [];

  if (data.length >= 7) {
    // 1. High Sugar vs Sleep Score
    const highSugarDays = data.filter(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (r: any) => Number(r.sugars) > 50 && r.sleep_score
    );
    if (highSugarDays.length >= 3) {
      const avgHighSugarSleep =
        highSugarDays.reduce(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (sum: number, r: any) => sum + Number(r.sleep_score),
          0
        ) / highSugarDays.length;
      const avgNormalSleep =
        data
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .filter((r: any) => Number(r.sugars) <= 50 && r.sleep_score)
          .reduce(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (sum: number, r: any) => sum + Number(r.sleep_score),
            0
          ) /
        (data.length - highSugarDays.length);

      if (avgHighSugarSleep < avgNormalSleep - 5) {
        patterns.push(
          'High sugar intake (>50g) correlates with a lower sleep score.'
        );
      }
    }

    // 2. Calories vs Mood
    const highCalDays = data.filter(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (r: any) => Number(r.calories) > 2500 && r.mood_value
    );
    if (highCalDays.length >= 3) {
      const avgHighCalMood =
        highCalDays.reduce(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (sum: number, r: any) => sum + Number(r.mood_value),
          0
        ) / highCalDays.length;
      // The threshold is 7 on the 1-10 scale it was written for, expressed on
      // the scale the value is stored in. Compared against the stored value as
      // a bare 7 it was true of every mood on record, so the pattern was
      // reported whenever the days existed, whatever the moods were. Converting
      // the average instead would round it, quietly moving the cut to 7.5.
      if (avgHighCalMood > chatScoreToMoodValue(7))
        patterns.push(
          'High calorie days (>2500) are associated with higher reported mood.'
        );
    }

    // 3. Sodium vs Sleep (High sodium can cause nighttime thirst/disruption)
    const highSodiumDays = data.filter(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (r: any) => Number(r.sodium) > 2300 && r.sleep_score
    );
    if (highSodiumDays.length >= 3) {
      patterns.push(
        'Frequent high sodium intake (>2300mg) detected; this may impact morning weight fluctuations.'
      );
    }
  }

  return {
    period_days: days,
    data_points: data.length,
    detected_patterns:
      patterns.length > 0
        ? patterns
        : ['No strong patterns detected in the current data range.'],
    raw_correlations: data
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((r: any) => ({
        date: dayString(r.entry_date),
        nutrition: {
          calories: Number(r.calories),
          protein: Number(r.protein),
          carbs: Number(r.carbs),
          fat: Number(r.fat),
          sugars: Number(r.sugars),
          sodium: Number(r.sodium),
          fiber: Number(r.fiber),
          saturated_fat: Number(r.sat_fat),
          cholesterol: Number(r.cholesterol),
          potassium: Number(r.potassium),
          vitamin_a: Number(r.vit_a),
          vitamin_c: Number(r.vit_c),
          calcium: Number(r.calcium),
          iron: Number(r.iron),
        },
        sleep_score: r.sleep_score,
        mood_value: r.mood_value,
      }))
      .slice(0, 7),
  };
}

async function generateCoachingPlan(
  userId: string,
  tz: string,
  goal: 'weight_loss' | 'muscle_gain' | 'maintenance'
): Promise<Record<string, unknown>> {
  // 1. Get recent trends to calculate TDEE
  const trends = await analyzeTrends(userId, tz, 14);
  const weightData = trends.weight.entries;
  const calorieData = trends.calories.entries;

  let estimatedTdee = 2200; // Fallback
  if (weightData.length >= 2 && calorieData.length >= 7) {
    const weightChange =
      weightData[weightData.length - 1].weight - weightData[0].weight;
    const totalCals = calorieData.reduce(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (sum: number, c: any) => sum + c.calories,
      0
    );
    const avgCals = totalCals / calorieData.length;

    // Weight change over 14 days. Note this window is shorter than
    // AdaptiveTdeeService's 28-day + 7-day-SMA window, where the same constant is
    // better justified; short windows carry proportionally more water/glycogen.
    const dailyCaloricBalance =
      (weightChange * ENERGY_DENSITY_KCAL_PER_KG) / 14;
    estimatedTdee = Math.round(avgCals - dailyCaloricBalance);
  }

  // 2. Set targets
  let targetCals = estimatedTdee;
  if (goal === 'weight_loss') targetCals -= 500;
  if (goal === 'muscle_gain') targetCals += 300;

  // 3. Find favorite high-protein foods for the shopping list
  const favorites = await coachRepository.getFrequentHighProteinFoods(userId);

  return {
    goal,
    current_estimated_tdee: estimatedTdee,
    recommended_targets: {
      daily_calories: targetCals,
      protein_grams: Math.round((targetCals * 0.3) / 4), // 30% protein
      carbs_grams: Math.round((targetCals * 0.4) / 4), // 40% carbs
      fat_grams: Math.round((targetCals * 0.3) / 9), // 30% fat
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    shopping_list_suggestions: favorites.map((r: any) => r.food_name),
    coaching_insight:
      goal === 'weight_loss' && trends.weight.trend === 'increasing'
        ? 'Your weight is currently trending up. To hit your weight loss goal, we need to bring daily calories down to ' +
          targetCals +
          '.'
        : 'You are on the right track for your ' + goal + ' goal.',
  };
}

function formatCalorieTargetReview(
  review: CalorieTargetReview,
  weightUnit: 'kg' | 'lbs'
): string {
  const rate = (kg: number | null): string =>
    kg === null
      ? 'n/a'
      : `${kgInUnit(kg, weightUnit) > 0 ? '+' : ''}${kgInUnit(kg, weightUnit)} ${weightUnit}/week`;
  const lines = [
    '# Calorie Target Review',
    '',
    `- Estimated maintenance: ${review.maintenanceKcal} kcal/day`,
    `- Saved calorie target: ${review.currentTargetKcal ?? 'none set'}${review.currentTargetKcal ? ' kcal/day' : ''}`,
    `- Days with food logged: ${review.daysLogged} of ${review.windowDays}`,
  ];
  if (review.status === 'learning') {
    lines.push(
      '',
      'The maintenance estimate is still learning; it needs a full window of reliable food and weight history. Do not recommend changing the target yet; explain that consistent logging and time for recent changes to settle are needed.'
    );
  } else if (review.status === 'low_logging') {
    lines.push(
      '',
      'Food was logged on too few days to judge the target. Do not recommend a change; ask the user to log more days first.'
    );
  } else {
    lines.push(
      `- Logged intake used by the estimate: ${review.averageIntakeKcal ?? 'n/a'} kcal${review.adherencePercent === null ? '' : ` (${review.adherencePercent}% of target)`}`,
      `- Rate the target implies: ${rate(review.impliedKgPerWeek)}`,
      `- Rate the weight trend shows: ${rate(review.observedKgPerWeek)}`
    );
    if (review.status === 'no_target') {
      lines.push('', 'No calorie target is saved.');
    } else if (review.status === 'on_track') {
      lines.push(
        '',
        'The weight trend matches what the target implies. Say plainly that no change is needed.'
      );
    } else if (review.followedTarget === false) {
      lines.push(
        '',
        'Intake was not within 10% of the target, so the gap is mostly how closely it was followed, not the target itself. Do not lower the target; ask how the week went.'
      );
    } else {
      lines.push(
        '',
        'Intake followed the target but the weight trend differs from what it implies. Check water retention, a recent change in activity, or missed weigh-ins before changing the target.'
      );
    }
    lines.push('', '## Targets at this maintenance');
    for (const o of review.options) {
      lines.push(
        `- ${rate(o.kgPerWeek)}: ${o.calories} kcal/day${o.belowFloor ? ' (below the safe minimum)' : ''}`
      );
    }
    if (review.suggestion) {
      const s = review.suggestion;
      lines.push(
        '',
        `For ${rate(s.kgPerWeek)}: ${s.calories} kcal/day${s.changeKcal === null ? '' : ` (${s.changeKcal >= 0 ? '+' : ''}${s.changeKcal} from today)`}.` +
          (s.belowFloor
            ? ' This is below the safe minimum; do not recommend it. Offer a slower rate.'
            : '')
      );
    } else {
      lines.push(
        '',
        'Ask which weekly rate the user wants, then call this tool again with desired_kg_per_week.'
      );
    }
  }
  lines.push(
    '',
    'This only reads data. Change the goal only after the user agrees, with sparky_manage_goals set_goals.'
  );
  return lines.join('\n');
}

export function buildCoachTools(userId: string, tz: string) {
  return {
    sparky_get_health_summary: tool({
      description:
        "Get a summary of the user's health status (Nutrition, Fitness, Vitals including weight, resting heart rate, overnight HRV and average workout heart rate, Hydration) for a specific date range. Nutrition values are in kcal and grams, from the same per-day totals as sparky_get_nutrition_summary (supplement doses included); avg_daily_* average over the days_logged days with any food or supplement logged. workout_count counts sessions, not exercise rows: the exercises of one logged or synced session, and a logged workout linked to the synced one on the same day, count once (strength exercises logged one by one on a day are one session; other separate rows are separate sessions); a session recorded by a device under 5 minutes is not a workout (one with no length recorded is), and the device's daily Active Calories summary is not a workout. Exercise calories count a linked pair once.",
      inputSchema: GetHealthSummarySchema,
      execute: async (rawArgs) => {
        const rawArgsWithDefaults = {
          start_date: rawArgs.start_date || 'today',
          end_date: rawArgs.end_date,
        };
        const parsed = GetHealthSummarySchema.safeParse(
          normalizeDayKeywords(rawArgsWithDefaults, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        const rangeError = toolDateRangeError(
          parsed.data.start_date!,
          parsed.data.end_date || parsed.data.start_date!,
          undefined,
          { allowDeferred: false }
        );
        if (rangeError) return ERRORS.VALIDATION(rangeError);
        try {
          const result = await getHealthSummary(
            userId,
            parsed.data.start_date!,
            parsed.data.end_date
          );
          return formatSuccess(result, 'Health Summary');
        } catch (error) {
          log('error', '[Coach Tool] getHealthSummary error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_analyze_trends: tool({
      description:
        'Analyze weight trends vs. calorie intake to identify plateaus or progress over a specified number of days.',
      inputSchema: AnalyzeTrendsSchema,
      execute: async (rawArgs) => {
        const parsed = AnalyzeTrendsSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const result = await analyzeTrends(userId, tz, parsed.data.days);
          return formatSuccess(result, 'Trend Analysis');
        } catch (error) {
          log('error', '[Coach Tool] analyzeTrends error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_30_day_trends: tool({
      description:
        "Get trends for the 30 days ending on end_date: food, goal adherence, exercise, mood, sleep, symptoms and weights. adherence compares each day with food logged before today with that day's goals: calories within 10% over or under, protein at or above the goal; goal is the goal on end_date. sync is as of now, whatever end_date is: it lists sources that write their own rows (activity, sleep, food, water and similar) with the local time of the latest written or edited row (food entries and single water entries count from when they were created, and in-place rewrites that don't mark a row updated don't move it). Weight readings are not listed there: each entry in weights carries its own source when one was recorded (readings from before sources were recorded have none), so an empty list or an old time does not mean the scale didn't sync. adherence or sync is null only if it could not be read. total_workouts counts sessions, not exercise rows: the exercises of one logged or synced session, and a logged workout linked to the synced one on the same day, count once (strength exercises logged one by one on a day are one session; other separate rows are separate sessions); a session recorded by a device under 5 minutes is not a workout (one with no length recorded is), and the device's daily Active Calories summary is not a workout. Exercise calories count a linked pair once. active_days are days with at least one counted session. For weight and calories over another number of days, use sparky_analyze_trends (days); the other trends here cover 30 days only.",
      inputSchema: Get30DayTrendsSchema,
      execute: async (rawArgs) => {
        const parsed = Get30DayTrendsSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const result = await get30DayTrends(userId, tz, parsed.data.end_date);
          return formatSuccess(result, '30-Day Trends');
        } catch (error) {
          log('error', '[Coach Tool] get30DayTrends error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_detect_patterns: tool({
      description:
        'Health Detective: Scans historical data for correlations between nutrition, sleep, and mood.',
      inputSchema: DetectPatternsSchema,
      execute: async (rawArgs) => {
        const parsed = DetectPatternsSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const result = await detectPatterns(userId, tz, parsed.data.days);
          return formatSuccess(result, 'Pattern Detection');
        } catch (error) {
          log('error', '[Coach Tool] detectPatterns error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_generate_coaching_plan: tool({
      description:
        'Auto-Coach: Generates a 7-day macro plan and shopping list based on your goal and weight trends.',
      inputSchema: GenerateCoachingPlanSchema,
      execute: async (rawArgs) => {
        const parsed = GenerateCoachingPlanSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          // target_weight is accepted by the schema but unused, as in MCP.
          const result = await generateCoachingPlan(
            userId,
            tz,
            parsed.data.goal
          );
          return formatSuccess(result, 'Coaching Plan');
        } catch (error) {
          log('error', '[Coach Tool] generateCoachingPlan error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
    sparky_review_calorie_target: tool({
      description:
        "Weekly check of the user's saved calorie target against their weight trend: estimated maintenance (adaptive TDEE), the weekly rate the target implies against the rate actually seen, adherence, and the calories for common or a chosen weekly rate (desired_kg_per_week). Read-only.",
      inputSchema: ReviewCalorieTargetSchema,
      execute: async (rawArgs) => {
        const parsed = ReviewCalorieTargetSchema.safeParse(rawArgs);
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const [review, prefs] = await Promise.all([
            calorieTargetReviewService.getCalorieTargetReview(
              userId,
              parsed.data.desired_kg_per_week
            ),
            preferenceService.getUserPreferences(
              actorUserIdFor(userId),
              userId
            ),
          ]);
          const text = formatCalorieTargetReview(
            review,
            prefs.default_weight_unit === 'lbs' ? 'lbs' : 'kg'
          );
          const breastfeeding =
            'breastfeeding_mode' in prefs &&
            prefs.breastfeeding_mode !== undefined &&
            prefs.breastfeeding_mode !== 'off';
          return breastfeeding
            ? `${text}\nBreastfeeding is on: the saved target does not include the extra breastfeeding calories, which the diary adds on top unless the day's goal rests on measured expenditure.`
            : text;
        } catch (error) {
          log('error', '[Coach Tool] reviewCalorieTarget error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
