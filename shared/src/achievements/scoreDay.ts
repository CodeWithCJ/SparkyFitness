import type { ActivitySport } from '../utils/activitySport.ts';
import type { AchievementRules } from './rules.ts';
import type { AchievementRecord, AchievementWorkout } from './workouts.ts';

export const ACHIEVEMENT_DAY_RULES = [
  'workout',
  'record',
  'steps',
  'food',
  'protein',
  'water',
  'sleep',
  'routine',
  'mood',
  'mindfulness',
] as const;
export type AchievementDayRule = (typeof ACHIEVEMENT_DAY_RULES)[number];

/** The targets a day was scored against, stored so a later edit reuses them. */
export interface AchievementDayTargets {
  stepGoal: number | null;
  proteinGoal: number | null;
  waterGoalMl: number | null;
  sleepNeedHours: number;
}

export interface AchievementDayInput {
  workouts: readonly AchievementWorkout[];
  records: readonly AchievementRecord[];
  steps: number;
  foodLogged: boolean;
  proteinG: number;
  waterMl: number;
  sleepSeconds: number;
  routine: boolean;
  mood: boolean;
  mindfulness: boolean;
}

/** One line of "how did I get these points". Ids and numbers only, no prose. */
export interface AchievementDayPart {
  rule: AchievementDayRule;
  xp: number;
  /** What was reached: minutes, records, steps, grams, ml or hours. */
  value?: number;
  target?: number;
  records?: AchievementRecord[];
}

/** What quests, streaks and badges count. */
export interface AchievementDayFacts {
  active: boolean;
  workouts: number;
  minutes: number;
  distanceM: number;
  steps: number;
  logged: boolean;
  sleptEnough: boolean;
  stepGoalMet: boolean;
  waterMet: boolean;
  wellbeing: boolean;
  records: number;
  sports: ActivitySport[];
}

export interface AchievementDayScore {
  xp: number;
  /** The parts add up to more than the day's limit. */
  capped: boolean;
  parts: AchievementDayPart[];
  facts: AchievementDayFacts;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Scores one day. A rule with no data adds nothing and is not listed. */
export function scoreAchievementDay(
  input: AchievementDayInput,
  targets: AchievementDayTargets,
  rules: AchievementRules
): AchievementDayScore {
  const parts: AchievementDayPart[] = [];
  const add = (part: AchievementDayPart) => {
    if (part.xp > 0) parts.push(part);
  };

  const minutes = input.workouts.reduce((sum, w) => sum + w.minutes, 0);
  add({
    rule: 'workout',
    xp: Math.min(
      rules.workout.maxXp,
      Math.floor(minutes * rules.workout.xpPerMinute)
    ),
    value: Math.floor(minutes),
  });

  const records = input.records.slice(0, rules.record.maxPerDay);
  add({
    rule: 'record',
    xp: records.length * rules.record.xp,
    value: records.length,
    records,
  });

  const { minGoals } = rules;
  const stepGoal =
    targets.stepGoal && targets.stepGoal > 0
      ? Math.max(targets.stepGoal, minGoals.steps)
      : rules.steps.defaultGoal;
  const stepGoalMet = input.steps >= stepGoal;
  add({
    rule: 'steps',
    xp: stepGoalMet
      ? rules.steps.fullXp
      : input.steps >= stepGoal / 2
        ? rules.steps.halfXp
        : 0,
    value: input.steps,
    target: stepGoal,
  });

  if (input.foodLogged) add({ rule: 'food', xp: rules.foodLogged });

  const atLeast = (goal: number | null, floor: number): number | null =>
    goal && goal > 0 ? Math.max(goal, floor) : null;
  const proteinGoal = atLeast(targets.proteinGoal, minGoals.proteinG);
  const waterGoalMl = atLeast(targets.waterGoalMl, minGoals.waterMl);
  if (proteinGoal && input.proteinG >= proteinGoal)
    add({
      rule: 'protein',
      xp: rules.protein,
      value: round1(input.proteinG),
      target: round1(proteinGoal),
    });

  const waterMet = !!waterGoalMl && input.waterMl >= waterGoalMl;
  if (waterMet)
    add({
      rule: 'water',
      xp: rules.water,
      value: Math.round(input.waterMl),
      target: Math.round(waterGoalMl),
    });

  const sleptEnough =
    input.sleepSeconds > 0 &&
    input.sleepSeconds >= targets.sleepNeedHours * 3600;
  if (sleptEnough)
    add({
      rule: 'sleep',
      xp: rules.sleep.xp,
      value: round1(input.sleepSeconds / 3600),
      target: targets.sleepNeedHours,
    });

  if (input.routine) add({ rule: 'routine', xp: rules.wellbeing });
  if (input.mood) add({ rule: 'mood', xp: rules.wellbeing });
  if (input.mindfulness) add({ rule: 'mindfulness', xp: rules.wellbeing });

  const earned = parts.reduce((sum, p) => sum + p.xp, 0);
  return {
    xp: Math.min(earned, rules.dailyCap),
    capped: earned > rules.dailyCap,
    parts,
    facts: {
      active: input.workouts.length > 0 || stepGoalMet,
      workouts: input.workouts.length,
      minutes,
      distanceM: input.workouts.reduce((sum, w) => sum + w.distanceM, 0),
      steps: input.steps,
      logged: input.foodLogged,
      sleptEnough,
      stepGoalMet,
      waterMet,
      wellbeing: input.routine || input.mood || input.mindfulness,
      records: records.length,
      sports: [
        ...new Set(
          input.workouts.map((w) => w.sport).filter((s) => s !== 'other')
        ),
      ],
    },
  };
}
