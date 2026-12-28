import {
  COACH_SIGNALS,
  isCoachSignalKey,
  type CoachSignalKey,
  type CoachSignalKind,
  type CoachWordValue,
} from '@workspace/shared';

/** English names for the numbers in a coach's fixed text. The wording is the
 * one the apps use in `coaches.signals`; a test compares them. */
const SIGNAL_NAMES: Record<CoachSignalKey, string> = {
  protein_pct_of_goal: 'Protein (% of goal)',
  carbs_pct_of_goal: 'Carbs (% of goal)',
  fiber_pct_of_goal: 'Fibre (% of goal)',
  calories_pct_of_goal: 'Calories (% of goal)',
  water_pct_of_goal: 'Water (% of goal)',
  steps_pct_of_goal: 'Steps (% of goal)',
  hours_since_strength: 'Hours since a strength workout',
  hours_since_hard_cardio: 'Hours since hard cardio',
  sleep_minutes_vs_avg: 'Sleep against your usual',
  training_load_ratio: 'Training load vs your 4-week average',
  weight_trend_direction: 'Weight trend',
  days_since_last_log: 'Days since you last logged',
  logging_streak_days: 'Logging streak',
  new_prs_since_last_checkin: 'New personal records',
  protein_goal_hit_streak_days: 'Days in a row your protein goal was met',
  calorie_goal_hit_streak_days: 'Days in a row you were on your calorie goal',
  stalled_lifts: 'Lifts that stopped progressing',
  mood_checkin_today: 'Mood check-in today (1 = yes)',
  mood_pct_of_avg: 'Mood today (% of your usual)',
  symptom_days_last_7: 'Symptom days (last 7 days)',
  focus_habit_done_today: 'Focus habit done today (1 = yes)',
  focus_habit_streak_days: 'Focus habit streak',
  cycle_phase: 'Cycle phase',
  workout_is_strength: 'Workout is strength (1 = yes)',
  workout_is_cardio: 'Workout is cardio (1 = yes)',
  workout_duration_min: 'Workout length',
  workout_hard: 'Workout was hard (1 = yes)',
  workout_new_pr: 'Workout set a record (1 = yes)',
};

/** What follows a number, with its space where the unit is a word. */
const KIND_SUFFIX: Partial<Record<CoachSignalKind, string>> = {
  percent: '%',
  hours: ' h',
  minutes: ' min',
  days: ' days',
};

const DIRECTION_WORDS: Partial<Record<CoachWordValue, string>> = {
  toward: 'toward your goal',
  away: 'away from your goal',
  flat: 'steady',
};

/** Numbers a message carries that are not signals (`extraFacts`). */
const EXTRA_FACTS: Record<string, { name: string; suffix?: string }> = {
  average_intake_percent_of_target: {
    name: 'Average intake (% of target)',
    suffix: '%',
  },
  protein_goal_from: { name: 'Protein goal now', suffix: ' g' },
  protein_goal_to: { name: 'Suggested protein goal', suffix: ' g' },
  observed_kg_per_week: { name: 'Weight change per week', suffix: ' kg' },
  observed_lbs_per_week: { name: 'Weight change per week', suffix: ' lbs' },
  expected_kg_per_week: { name: 'Expected per week', suffix: ' kg' },
  expected_lbs_per_week: { name: 'Expected per week', suffix: ' lbs' },
  finding: { name: 'What stands out' },
  link_strength: { name: 'Strength of the link' },
  days_compared: { name: 'Days compared' },
  plan_step_up: { name: 'Exercises to step up' },
  plan_lighter: { name: 'Exercises to make lighter' },
  workout_minutes: { name: SIGNAL_NAMES.workout_duration_min, suffix: ' min' },
};

/** "days_logged" as "Days logged", for a fact without a name of its own. */
function wordsOf(name: string): string {
  const words = name.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "Steps (% of goal): 30%": one number behind a message, in words. */
export function coachFactText(name: string, value: number | string): string {
  if (isCoachSignalKey(name)) {
    const shown =
      typeof value === 'number'
        ? `${value}${KIND_SUFFIX[COACH_SIGNALS[name].kind] ?? ''}`
        : (DIRECTION_WORDS[value as CoachWordValue] ?? value);
    return `${SIGNAL_NAMES[name]}: ${shown}`;
  }
  const fact = EXTRA_FACTS[name];
  return `${fact?.name ?? wordsOf(name)}: ${value}${fact?.suffix ?? ''}`;
}
