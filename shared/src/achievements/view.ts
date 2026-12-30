/** What both apps work out the same way before drawing Achievements. */
import type { AchievementsOverview } from '../schemas/api/Achievements.api.zod.ts';
import {
  ACHIEVEMENT_BADGE_IDS,
  ACHIEVEMENT_BADGE_TIERS,
  ACHIEVEMENT_TIERS,
  type AchievementBadgeId,
  type AchievementTier,
  type AchievementTieredBadge,
} from './badges.ts';
import type { AwardEventColor } from './events.ts';

export const ACHIEVEMENT_TIER_COLORS: Record<AchievementTier, string> = {
  bronze: '#A9683A',
  silver: '#718096',
  gold: '#B7800E',
  platinum: '#25807F',
  diamond: '#2F6FD0',
  legend: '#C2366B',
};

export const AWARD_EVENT_COLOR_HEX: Record<AwardEventColor, string> = {
  blue: '#2F6BEA',
  green: '#2F7D4F',
  orange: '#C2580C',
  purple: '#7C4DCC',
  red: '#C0392B',
  teal: '#1F7F86',
};

/** One-off badges have no tier; they all share one colour. */
export const ACHIEVEMENT_SINGLE_COLOR = '#5B61C9';

/** The outline of every badge, in a 100 by 108 box. */
export const ACHIEVEMENT_BADGE_SHAPE =
  'M44 4a12 12 0 0 1 12 0l32 18.5a12 12 0 0 1 6 10.4v42.2a12 12 0 0 1 -6 10.4l-32 18.5a12 12 0 0 1 -12 0l-32 -18.5a12 12 0 0 1 -6 -10.4v-42.2a12 12 0 0 1 6 -10.4z';

const isTiered = (id: AchievementBadgeId): id is AchievementTieredBadge =>
  id in ACHIEVEMENT_BADGE_TIERS;

export const ACHIEVEMENT_TIERED_BADGES = ACHIEVEMENT_BADGE_IDS.filter(isTiered);

/** Early Supporter is only shown to who has it: nobody else can earn it now. */
export const ACHIEVEMENT_SINGLE_BADGES = ACHIEVEMENT_BADGE_IDS.filter(
  (id) => !isTiered(id)
);

export interface AchievementBadgeProgress {
  badge: AchievementTieredBadge;
  value: number;
  /** Tiers earned, 0 to the badge's number of tiers. */
  tier: number;
  steps: readonly number[];
  /** What the next tier needs; null at the top. */
  next: number | null;
  /** 0 to 1 towards the next tier. */
  fraction: number;
}

export function achievementBadgeProgress(
  badge: AchievementTieredBadge,
  overview: Pick<AchievementsOverview, 'badges' | 'badge_progress'>
): AchievementBadgeProgress {
  const steps: readonly number[] = ACHIEVEMENT_BADGE_TIERS[badge];
  const value = overview.badge_progress[badge] ?? 0;
  // From the badges held, since a settled one stays when its data goes.
  const tier = Math.max(
    0,
    ...overview.badges.filter((b) => b.badge === badge).map((b) => b.tier)
  );
  const next = steps[tier] ?? null;
  return {
    badge,
    value,
    tier,
    steps,
    next,
    fraction: next === null ? 1 : Math.min(1, value / next),
  };
}

export const achievementTierName = (tier: number): AchievementTier =>
  ACHIEVEMENT_TIERS[Math.min(Math.max(tier, 1), ACHIEVEMENT_TIERS.length) - 1]!;

/** 0 to 1 through the current level. */
export function achievementLevelFraction({
  level,
  total_xp,
}: Pick<AchievementsOverview, 'level' | 'total_xp'>): number {
  const size = level.nextXp - level.startXp;
  return size > 0
    ? Math.min(1, Math.max(0, (total_xp - level.startXp) / size))
    : 0;
}

/** What has not been announced to the person yet. */
export function unseenAchievements(overview: AchievementsOverview): {
  level: number | null;
  badges: AchievementsOverview['badges'];
} {
  return {
    level:
      overview.level.level > overview.last_seen_level
        ? overview.level.level
        : null,
    badges: overview.badges.filter((b) => !b.seen),
  };
}
