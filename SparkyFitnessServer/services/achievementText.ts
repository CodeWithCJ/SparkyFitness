/**
 * English names for the places the server has to put an award into words: a
 * Social post read by an app that does not know awards, and the AI tools. The
 * apps translate the same ids themselves.
 */
import {
  ACHIEVEMENT_BADGE_TIERS,
  ACHIEVEMENT_TIERS,
  type AchievementBadgeId,
  type AwardBadgeEvent,
} from '@workspace/shared';

const BADGE_NAMES: Record<AchievementBadgeId, string> = {
  workouts: 'Workouts',
  distance: 'Distance',
  active_weeks: 'Active Weeks',
  well_rested: 'Well Rested',
  days_logged: 'Days Logged',
  records: 'Personal Records',
  variety: 'Mix It Up',
  challenges: 'Challenges',
  races: 'Races',
  first_half_marathon: 'First Half Marathon',
  first_marathon: 'First Marathon',
  first_workout: 'First Workout',
  first_step_goal: 'First Step Goal',
  first_quest: 'First Quest',
  perfect_week: 'Perfect Week',
  comeback: 'Comeback',
  early_supporter: 'Early Supporter',
};

export function badgeName(b: {
  badge: string;
  tier: number;
  event?: AwardBadgeEvent | null;
}): string {
  if (b.event) return b.event.title;
  const name = (BADGE_NAMES as Partial<Record<string, string>>)[b.badge];
  if (!name) return 'Badge';
  const tier = ACHIEVEMENT_TIERS[b.tier - 1];
  return b.badge in ACHIEVEMENT_BADGE_TIERS && tier
    ? `${name}: ${tier[0]!.toUpperCase()}${tier.slice(1)}`
    : name;
}
