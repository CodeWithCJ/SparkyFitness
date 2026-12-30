/** Badge ids and thresholds. Names and pictures belong to the apps. */
import { daysBetween } from '../utils/timezone.ts';
import { weekStartOf } from '../utils/trainingConsistency.ts';
import type { AchievementRules } from './rules.ts';
import type {
  AchievementFactsByDay,
  AchievementQuestProgress,
} from './week.ts';

export const ACHIEVEMENT_TIERS = [
  'bronze',
  'silver',
  'gold',
  'platinum',
  'diamond',
  'legend',
] as const;
export type AchievementTier = (typeof ACHIEVEMENT_TIERS)[number];

export const ACHIEVEMENT_BADGE_IDS = [
  'workouts',
  'distance',
  'active_weeks',
  'well_rested',
  'days_logged',
  'records',
  'variety',
  'challenges',
  'first_workout',
  'first_step_goal',
  'first_quest',
  'perfect_week',
  'comeback',
  'early_supporter',
] as const;
export type AchievementBadgeId = (typeof ACHIEVEMENT_BADGE_IDS)[number];

/** Badges counted towards; the value each tier needs, Bronze first. */
export const ACHIEVEMENT_BADGE_TIERS = {
  workouts: [10, 50, 150, 400, 800, 1500],
  /** Kilometres. */
  distance: [25, 100, 500, 1500, 4000, 10000],
  active_weeks: [2, 8, 26, 52, 130, 260],
  well_rested: [7, 30, 100, 300, 700, 1500],
  days_logged: [3, 30, 100, 365, 1000, 1825],
  records: [1, 10, 30, 75, 150, 300],
  /** Different activity types. */
  variety: [3, 5, 7],
  /** Challenges finished. */
  challenges: [1, 5, 15],
} as const satisfies Partial<Record<AchievementBadgeId, readonly number[]>>;
export type AchievementTieredBadge = keyof typeof ACHIEVEMENT_BADGE_TIERS;

/** Days without an active day that make the next one a comeback. */
export const ACHIEVEMENT_COMEBACK_DAYS = 14;

export interface EarnedAchievementBadge {
  badge: AchievementBadgeId;
  /** 1 (Bronze) to 6 (Legend); 1 for a badge with a single level. */
  tier: number;
  earnedOn: string;
}

export interface AchievementBadgeInput {
  facts: AchievementFactsByDay;
  /** Every week's quests. */
  quests: readonly (readonly AchievementQuestProgress[])[];
  /** The day each finished challenge was finalised. */
  challengesFinished: readonly string[];
  rules: AchievementRules;
}

export interface AchievementBadgeResult {
  earned: EarnedAchievementBadge[];
  /** The running count behind each tiered badge. */
  progress: Record<AchievementTieredBadge, number>;
}

/** Everything the person's scored days have earned, with the day each was reached. */
export function evaluateAchievementBadges({
  facts,
  quests,
  challengesFinished,
  rules,
}: AchievementBadgeInput): AchievementBadgeResult {
  const earned: EarnedAchievementBadge[] = [];
  const progress: Record<AchievementTieredBadge, number> = {
    workouts: 0,
    distance: 0,
    active_weeks: 0,
    well_rested: 0,
    days_logged: 0,
    records: 0,
    variety: 0,
    challenges: 0,
  };
  const reach = (badge: AchievementTieredBadge, value: number, day: string) => {
    const before = progress[badge];
    progress[badge] = value;
    ACHIEVEMENT_BADGE_TIERS[badge].forEach((needed, i) => {
      if (before < needed && value >= needed)
        earned.push({ badge, tier: i + 1, earnedOn: day });
    });
  };
  const singles = new Set<AchievementBadgeId>();
  const once = (badge: AchievementBadgeId, day: string) => {
    if (singles.has(badge)) return;
    singles.add(badge);
    earned.push({ badge, tier: 1, earnedOn: day });
  };

  const sports = new Set<string>();
  const activeInWeek = new Map<string, number>();
  let meters = 0;
  let lastActive: string | null = null;
  for (const [day, f] of [...facts].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (f.workouts > 0) {
      reach('workouts', progress.workouts + f.workouts, day);
      once('first_workout', day);
    }
    if (f.distanceM > 0) {
      meters += f.distanceM;
      reach('distance', meters / 1000, day);
    }
    if (f.sleptEnough) reach('well_rested', progress.well_rested + 1, day);
    if (f.logged) reach('days_logged', progress.days_logged + 1, day);
    if (f.records > 0) reach('records', progress.records + f.records, day);
    if (f.stepGoalMet) once('first_step_goal', day);
    for (const s of f.sports) sports.add(s);
    if (sports.size > progress.variety) reach('variety', sports.size, day);
    if (f.active) {
      if (
        lastActive &&
        daysBetween(lastActive, day) > ACHIEVEMENT_COMEBACK_DAYS
      )
        once('comeback', day);
      lastActive = day;
      const week = weekStartOf(day);
      const count = (activeInWeek.get(week) ?? 0) + 1;
      activeInWeek.set(week, count);
      if (count === rules.week.activeDays)
        reach('active_weeks', progress.active_weeks + 1, day);
    }
  }

  const done = (q: AchievementQuestProgress) => q.completedOn;
  const completions = quests.flatMap((w) => w.flatMap((q) => done(q) ?? []));
  if (completions.length) once('first_quest', completions.sort()[0]!);
  const perfect = quests
    .filter((w) => w.length > 0 && w.every(done))
    .map((w) => w.map((q) => done(q)!).sort()[w.length - 1]!)
    .sort();
  if (perfect.length) once('perfect_week', perfect[0]!);

  [...challengesFinished]
    .sort()
    .forEach((day, i) => reach('challenges', i + 1, day));
  progress.distance = Math.round(progress.distance * 10) / 10;
  return { earned, progress };
}
