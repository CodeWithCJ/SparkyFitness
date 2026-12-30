/** Weekly quests and the weekly streak. Weeks run Monday to Sunday. */
import { addDays, daysBetween } from '../utils/timezone.ts';
import type { AchievementRules } from './rules.ts';
import type { AchievementDayFacts } from './scoreDay.ts';

export const ACHIEVEMENT_PERSONAL_QUESTS = [
  'minutes',
  'steps',
  'logged_days',
  'sleep_nights',
  'water_days',
  'wellbeing_days',
] as const;
export type AchievementPersonalQuest =
  (typeof ACHIEVEMENT_PERSONAL_QUESTS)[number];
export type AchievementQuestKind = 'active_days' | AchievementPersonalQuest;

export interface AchievementQuest {
  kind: AchievementQuestKind;
  target: number;
  xp: number;
}

export interface AchievementQuestProgress extends AchievementQuest {
  progress: number;
  /** The day the target was reached; its XP belongs to that day. */
  completedOn: string | null;
}

export type AchievementFactsByDay = ReadonlyMap<string, AchievementDayFacts>;

/** What a day adds to a quest. */
function questValue(
  kind: AchievementQuestKind,
  f: AchievementDayFacts
): number {
  switch (kind) {
    case 'active_days':
      return Number(f.active);
    case 'minutes':
      return Math.floor(f.minutes);
    case 'steps':
      return f.steps;
    case 'logged_days':
      return Number(f.logged);
    case 'sleep_nights':
      return Number(f.sleptEnough);
    case 'water_days':
      return Number(f.waterMet);
    case 'wellbeing_days':
      return Number(f.wellbeing);
  }
}

/**
 * Limits on a personal target. The top is a healthy week, not a stretch: a
 * person already above it is never pushed further.
 */
const LIMITS: Readonly<
  Record<
    AchievementPersonalQuest,
    { min: number; max: number; step: number; start: number }
  >
> = {
  minutes: { min: 30, max: 300, step: 5, start: 60 },
  steps: { min: 14_000, max: 70_000, step: 500, start: 28_000 },
  logged_days: { min: 2, max: 6, step: 1, start: 4 },
  sleep_nights: { min: 2, max: 6, step: 1, start: 3 },
  water_days: { min: 2, max: 6, step: 1, start: 3 },
  wellbeing_days: { min: 2, max: 6, step: 1, start: 3 },
};
const STARTER_QUESTS: readonly AchievementPersonalQuest[] = [
  'minutes',
  'logged_days',
];
const HISTORY_DAYS = 28;
const STRETCH = 1.08;
const EASE = 0.9;

export interface PlanAchievementWeekInput {
  weekStart: string;
  startDay: string;
  /** Scored days before the week (at least the last 28). */
  facts: AchievementFactsByDay;
  /** Earlier weeks' quests, newest first. */
  previous: readonly (readonly AchievementQuestProgress[])[];
  rules: AchievementRules;
}

/**
 * The quests of a week, fixed when it is first scored. A week the person
 * joined part-way through has none.
 */
export function planAchievementWeek({
  weekStart,
  startDay,
  facts,
  previous,
  rules,
}: PlanAchievementWeekInput): AchievementQuest[] {
  if (startDay > weekStart) return [];
  const days = Math.min(HISTORY_DAYS, daysBetween(startDay, weekStart));
  const weekly = new Map<AchievementPersonalQuest, number>();
  for (const kind of ACHIEVEMENT_PERSONAL_QUESTS) {
    let sum = 0;
    for (let i = 1; i <= days; i++) {
      const f = facts.get(addDays(weekStart, -i));
      if (f) sum += questValue(kind, f);
    }
    // Under a week of history is too little to average.
    if (days >= 7 && sum > 0) weekly.set(kind, (sum / days) * 7);
  }
  // Only what the person already does, two at a time, taking turns.
  const used = ACHIEVEMENT_PERSONAL_QUESTS.filter((k) => weekly.has(k));
  const turn = Math.floor(daysBetween('2024-01-01', weekStart) / 7);
  const kinds: AchievementPersonalQuest[] = [];
  for (let i = 0; i < Math.min(2, used.length); i++)
    kinds.push(used[(turn + i) % used.length]!);
  for (const k of STARTER_QUESTS)
    if (kinds.length < 2 && !kinds.includes(k)) kinds.push(k);

  const personal = kinds.map((kind): AchievementQuest => {
    const { min, max, step, start } = LIMITS[kind];
    const average = weekly.get(kind);
    const fit = (value: number, round: (n: number) => number) =>
      Math.min(max, Math.max(min, round(value / step) * step));
    let target =
      average === undefined ? start : fit(average * STRETCH, Math.ceil);
    // A target that was missed eases off and only rises again once met.
    const last = previous.flatMap((q) => q.filter((x) => x.kind === kind))[0];
    if (last && !last.completedOn)
      target = Math.min(target, fit(last.target * EASE, Math.floor));
    return { kind, target, xp: rules.week.personalXp };
  });
  return [
    {
      kind: 'active_days',
      target: rules.week.activeDays,
      xp: rules.week.activeDaysXp,
    },
    ...personal,
  ];
}

export function scoreAchievementQuests(
  weekStart: string,
  quests: readonly AchievementQuest[],
  facts: AchievementFactsByDay
): AchievementQuestProgress[] {
  return quests.map(({ kind, target, xp }) => {
    let progress = 0;
    let completedOn: string | null = null;
    for (let i = 0; i < 7; i++) {
      const day = addDays(weekStart, i);
      const f = facts.get(day);
      if (!f) continue;
      progress += questValue(kind, f);
      if (!completedOn && progress >= target) completedOn = day;
    }
    return { kind, target, xp, progress, completedOn };
  });
}

/** Where the weekly streak stands after a week. */
export interface AchievementStreak {
  weeks: number;
  /** Rest-week passes in hand. */
  passes: number;
  /** Active weeks counted towards the next pass. */
  towardsPass: number;
}
export const NO_ACHIEVEMENT_STREAK: AchievementStreak = {
  weeks: 0,
  passes: 0,
  towardsPass: 0,
};

/**
 * The streak after a week with `activeDays` active days. An open week (not
 * over yet) or the part week a person starts in can add to it, never break it.
 */
export function nextAchievementStreak(
  before: AchievementStreak,
  activeDays: number,
  { open, partial }: { open: boolean; partial: boolean },
  rules: AchievementRules
): AchievementStreak & { usedPass: boolean } {
  const { week } = rules;
  if (activeDays >= week.activeDays) {
    const full = before.passes >= week.maxPasses;
    const counted = full ? 0 : before.towardsPass + 1;
    const earned = counted >= week.weeksPerPass;
    return {
      weeks: before.weeks + 1,
      passes: before.passes + Number(earned),
      towardsPass: earned ? 0 : counted,
      usedPass: false,
    };
  }
  if (open || partial || before.weeks === 0)
    return { ...before, usedPass: false };
  if (before.passes > 0)
    return { ...before, passes: before.passes - 1, usedPass: true };
  return { ...before, weeks: 0, usedPass: false };
}
