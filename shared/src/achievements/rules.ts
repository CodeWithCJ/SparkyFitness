/**
 * What earns XP, and how much. The only place these values live: the server
 * scores with them, and web and mobile read them to explain the points.
 *
 * Never add a rule for weight change, eating under a target, fasting length,
 * weigh-ins, medication, cycle, symptoms or labs: the feature rewards effort
 * and consistency, never a body or restriction outcome.
 *
 * Changing a value means a new version. A stored day keeps the version it was
 * scored with, so an edit to an old day never re-prices it.
 */
export const ACHIEVEMENT_RULES_VERSION = 1;

export interface AchievementRules {
  /** The most XP one day can earn, weekly quests excluded. */
  dailyCap: number;
  workout: {
    xpPerMinute: number;
    maxXp: number;
    /** A workout counts from this many minutes... */
    minMinutes: number;
    /** ...or from this many completed working sets. */
    minWorkingSets: number;
    /** Minutes credited per completed working set when no time was recorded. */
    minutesPerSet: number;
  };
  record: {
    xp: number;
    maxPerDay: number;
    /** Earlier attempts needed before a best counts as a record. */
    minEarlier: number;
    /** A pace record needs at least this distance. */
    minPaceMeters: number;
  };
  steps: { halfXp: number; fullXp: number; defaultGoal: number };
  foodLogged: number;
  protein: number;
  water: number;
  /** A goal below these is scored as these, so a tiny goal earns nothing extra. */
  minGoals: { steps: number; proteinG: number; waterMl: number };
  sleep: { xp: number; defaultHours: number };
  /** Each of: a routine ticked, a mood logged, a mindfulness session. */
  wellbeing: number;
  week: {
    /** Active days that complete the main quest and keep the streak. */
    activeDays: number;
    activeDaysXp: number;
    personalXp: number;
    /** Active weeks that earn one rest-week pass. */
    weeksPerPass: number;
    maxPasses: number;
  };
}

const VERSION_1: AchievementRules = {
  dailyCap: 150,
  workout: {
    xpPerMinute: 1,
    maxXp: 60,
    minMinutes: 10,
    minWorkingSets: 3,
    minutesPerSet: 3,
  },
  record: { xp: 25, maxPerDay: 2, minEarlier: 2, minPaceMeters: 1600 },
  steps: { halfXp: 5, fullXp: 10, defaultGoal: 8000 },
  foodLogged: 10,
  protein: 10,
  water: 5,
  minGoals: { steps: 3000, proteinG: 40, waterMl: 1000 },
  sleep: { xp: 10, defaultHours: 7 },
  wellbeing: 5,
  week: {
    activeDays: 4,
    activeDaysXp: 50,
    personalXp: 30,
    weeksPerPass: 8,
    maxPasses: 2,
  },
};

const RULES: Readonly<Record<number, AchievementRules>> = { 1: VERSION_1 };

/** The rules a stored day or week was scored with; an unknown version reads as the current one. */
export function achievementRules(
  version: number = ACHIEVEMENT_RULES_VERSION
): AchievementRules {
  return RULES[version] ?? RULES[ACHIEVEMENT_RULES_VERSION]!;
}

/** Hours after it is awarded in which a badge still goes away with its data. */
export const ACHIEVEMENT_BADGE_SETTLE_HOURS = 48;
