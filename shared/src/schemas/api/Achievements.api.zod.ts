/** `/api/v2/achievements` (owner-only). Ids and numbers; the apps supply the words. */
import { z } from 'zod';
import {
  ACHIEVEMENT_BADGE_IDS,
  ACHIEVEMENT_BADGE_TIERS,
} from '../../achievements/badges.ts';
import {
  AWARD_EVENT_COLORS,
  AWARD_EVENT_ICONS,
  awardBadgeEventSchema,
} from '../../achievements/events.ts';
import { ACHIEVEMENT_RANKS } from '../../achievements/levels.ts';
import { ACHIEVEMENT_DAY_RULES } from '../../achievements/scoreDay.ts';
import { ACHIEVEMENT_PERSONAL_QUESTS } from '../../achievements/week.ts';
import { ACHIEVEMENT_MARK_KINDS } from '../../achievements/workouts.ts';
import { isDayString } from '../../utils/timezone.ts';
import { SOCIAL_HANDLE_PATTERN } from '../../social/text.ts';

const daySchema = z.string().refine(isDayString, 'Must be YYYY-MM-DD');
const rankIds = ACHIEVEMENT_RANKS.map((r) => r.id);

export const achievementLevelSchema = z.object({
  level: z.number(),
  rank: z.enum(rankIds as [(typeof rankIds)[number], ...typeof rankIds]),
  stars: z.number(),
  startXp: z.number(),
  nextXp: z.number(),
});

export const achievementDayPartSchema = z.object({
  rule: z.enum(ACHIEVEMENT_DAY_RULES),
  xp: z.number(),
  value: z.number().optional(),
  target: z.number().optional(),
  records: z
    .array(
      z.object({
        kind: z.enum(ACHIEVEMENT_MARK_KINDS),
        key: z.string(),
        name: z.string().nullable(),
        value: z.number(),
        previous: z.number(),
      })
    )
    .optional(),
});

export const achievementDaySchema = z.object({
  day: z.string(),
  xp: z.number(),
  /** XP of the weekly quests completed that day, outside the daily limit. */
  quest_xp: z.number(),
  capped: z.boolean(),
  parts: z.array(achievementDayPartSchema),
});
export type AchievementDay = z.infer<typeof achievementDaySchema>;

export const achievementQuestSchema = z.object({
  kind: z.enum(['active_days', ...ACHIEVEMENT_PERSONAL_QUESTS]),
  target: z.number(),
  xp: z.number(),
  progress: z.number(),
  completedOn: z.string().nullable(),
});

export const achievementBadgeSchema = z.object({
  badge: z.string(),
  tier: z.number(),
  source: z.enum(['live', 'event', 'early_supporter']),
  year: z.number().nullable(),
  earned_on: z.string(),
  seen: z.boolean(),
  /** Set on a limited-event badge. */
  event: awardBadgeEventSchema.nullable(),
});
export type AchievementBadge = z.infer<typeof achievementBadgeSchema>;

const tieredBadgeIds = ACHIEVEMENT_BADGE_IDS.filter(
  (id) => id in ACHIEVEMENT_BADGE_TIERS
);

export const achievementsOverviewSchema = z.object({
  /** Null until the person is first scored, a minute or so after sign-up. */
  start_day: z.string().nullable(),
  total_xp: z.number(),
  level: achievementLevelSchema,
  last_seen_level: z.number(),
  today: achievementDaySchema,
  week: z.object({
    week_start: z.string(),
    active_days: z.number(),
    /** The active days themselves, oldest first. */
    active_on: z.array(z.string()),
    quests: z.array(achievementQuestSchema),
  }),
  streak: z.object({ weeks: z.number(), passes: z.number() }),
  badges: z.array(achievementBadgeSchema),
  /** The running count behind each tiered badge. */
  badge_progress: z.partialRecord(
    z.enum(tieredBadgeIds as [string, ...string[]]),
    z.number()
  ),
  leaderboard: z.object({
    joined: z.boolean(),
    handle: z.string().nullable(),
    /** Set when they use Social; joining then takes no handle. */
    social_handle: z.string().nullable(),
  }),
});
export type AchievementsOverview = z.infer<typeof achievementsOverviewSchema>;

export const achievementEventSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  starts: z.string(),
  ends: z.string(),
  goal: z.string(),
  target: z.number(),
  icon: z.enum(AWARD_EVENT_ICONS),
  color: z.enum(AWARD_EVENT_COLORS),
  state: z.enum(['upcoming', 'running', 'ended']),
  progress: z.number(),
  /** The badge's date, once it is earned. */
  earned_on: z.string().nullable(),
});
export type AchievementEvent = z.infer<typeof achievementEventSchema>;
export const achievementEventsSchema = z.object({
  /** Running first, then upcoming, then ended, newest first. */
  events: z.array(achievementEventSchema),
});
export type AchievementEvents = z.infer<typeof achievementEventsSchema>;

export const ACHIEVEMENT_HISTORY_MAX_DAYS = 366;
export const achievementHistoryQuerySchema = z
  .object({ from: daySchema, to: daySchema })
  .refine((q) => q.from <= q.to, 'from must not be after to');
export const achievementHistorySchema = z.object({
  days: z.array(achievementDaySchema),
});
export type AchievementHistory = z.infer<typeof achievementHistorySchema>;

export const achievementsSeenBodySchema = z.object({
  level: z.number().int().min(1).max(50).optional(),
  badges: z
    .array(
      z.object({
        badge: z.string().min(1).max(80),
        tier: z.number().int().min(1).max(6),
      })
    )
    .max(200)
    .optional(),
});
export type AchievementsSeenBody = z.infer<typeof achievementsSeenBodySchema>;

export const achievementLeaderboardQuerySchema = z.object({
  period: z.enum(['week', 'month']).default('week'),
});
export type AchievementLeaderboardPeriod = z.infer<
  typeof achievementLeaderboardQuerySchema
>['period'];

export const achievementLeaderboardJoinBodySchema = z.object({
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(SOCIAL_HANDLE_PATTERN)
    .optional(),
});

export const achievementLeaderboardSchema = z.object({
  period: z.enum(['week', 'month']),
  from: z.string(),
  to: z.string(),
  /** Equal XP shares a rank. */
  rows: z.array(
    z.object({
      rank: z.number(),
      handle: z.string(),
      level: z.number(),
      stars: z.number(),
      xp: z.number(),
      is_me: z.boolean(),
    })
  ),
});
export type AchievementLeaderboard = z.infer<
  typeof achievementLeaderboardSchema
>;
