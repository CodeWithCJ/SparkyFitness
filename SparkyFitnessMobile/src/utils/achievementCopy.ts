/** Names and units for the ids the server sends; kept in step with the web's
 * `pages/Achievements/achievementCopy.ts`. */
import type { TFunction } from 'i18next';
import {
  ACHIEVEMENT_BADGE_TIERS,
  achievementTierName,
  type AchievementBadge,
  type AchievementBadgeId,
  type AchievementDay,
  type AchievementRank,
  type AchievementTier,
  type AchievementTieredBadge,
  type AchievementsOverview,
  type AwardEventGoal,
} from '@workspace/shared';

export type DayPart = AchievementDay['parts'][number];
export type Quest = AchievementsOverview['week']['quests'][number];

/** Amounts in the person's own units and language. */
export interface AchievementFormat {
  number: (n: number, digits?: number) => string;
  /** From km. */
  distance: (km: number) => string;
  /** From kg. */
  weight: (kg: number) => string;
  /** From minutes per km. */
  pace: (minutesPerKm: number) => string;
  /** From ml. */
  water: (ml: number) => string;
  /** From hours. */
  hours: (hours: number) => string;
}

export function rankName(t: TFunction, rank: AchievementRank): string {
  switch (rank) {
    case 'spark':
      return t('achievements.rank.spark', 'Spark');
    case 'ember':
      return t('achievements.rank.ember', 'Ember');
    case 'flame':
      return t('achievements.rank.flame', 'Flame');
    case 'blaze':
      return t('achievements.rank.blaze', 'Blaze');
    case 'beacon':
      return t('achievements.rank.beacon', 'Beacon');
    case 'lightning':
      return t('achievements.rank.lightning', 'Lightning');
  }
}

export function tierName(t: TFunction, tier: AchievementTier): string {
  switch (tier) {
    case 'bronze':
      return t('achievements.tier.bronze', 'Bronze');
    case 'silver':
      return t('achievements.tier.silver', 'Silver');
    case 'gold':
      return t('achievements.tier.gold', 'Gold');
    case 'platinum':
      return t('achievements.tier.platinum', 'Platinum');
    case 'diamond':
      return t('achievements.tier.diamond', 'Diamond');
    case 'legend':
      return t('achievements.tier.legend', 'Legend');
  }
}

export function badgeName(t: TFunction, id: AchievementBadgeId): string {
  switch (id) {
    case 'workouts':
      return t('achievements.badge.workouts', 'Workouts');
    case 'distance':
      return t('achievements.badge.distance', 'Distance');
    case 'active_weeks':
      return t('achievements.badge.activeWeeks', 'Active Weeks');
    case 'well_rested':
      return t('achievements.badge.wellRested', 'Well Rested');
    case 'days_logged':
      return t('achievements.badge.daysLogged', 'Days Logged');
    case 'records':
      return t('achievements.badge.records', 'Personal Records');
    case 'variety':
      return t('achievements.badge.variety', 'Mix It Up');
    case 'challenges':
      return t('achievements.badge.challenges', 'Challenges');
    case 'races':
      return t('achievements.badge.races', 'Races');
    case 'first_half_marathon':
      return t('achievements.badge.firstHalfMarathon', 'First Half Marathon');
    case 'first_marathon':
      return t('achievements.badge.firstMarathon', 'First Marathon');
    case 'first_workout':
      return t('achievements.badge.firstWorkout', 'First Workout');
    case 'first_step_goal':
      return t('achievements.badge.firstStepGoal', 'First Step Goal');
    case 'first_quest':
      return t('achievements.badge.firstQuest', 'First Quest');
    case 'perfect_week':
      return t('achievements.badge.perfectWeek', 'Perfect Week');
    case 'comeback':
      return t('achievements.badge.comeback', 'Comeback');
    case 'early_supporter':
      return t('achievements.badge.earlySupporter', 'Early Supporter');
  }
}

/** What a badge is for. */
export function badgeDescription(t: TFunction, id: AchievementBadgeId): string {
  switch (id) {
    case 'workouts':
      return t(
        'achievements.about.workouts',
        'Finish workouts of at least 10 minutes, or 3 working sets.'
      );
    case 'distance':
      return t(
        'achievements.about.distance',
        'Add up the distance of your workouts.'
      );
    case 'active_weeks':
      return t(
        'achievements.about.activeWeeks',
        'Be active on 4 days in a week.'
      );
    case 'well_rested':
      return t(
        'achievements.about.wellRested',
        'Sleep as long as you need to.'
      );
    case 'days_logged':
      return t('achievements.about.daysLogged', 'Log food on different days.');
    case 'records':
      return t(
        'achievements.about.records',
        'Beat your own best lift, distance or pace.'
      );
    case 'variety':
      return t(
        'achievements.about.variety',
        'Try different kinds of activity.'
      );
    case 'challenges':
      return t(
        'achievements.about.challenges',
        'Finish challenges with other people.'
      );
    case 'races':
      return t(
        'achievements.about.races',
        'Finish races and add your official time to the race log.'
      );
    case 'first_half_marathon':
      return t(
        'achievements.about.firstHalfMarathon',
        'Finish your first half marathon.'
      );
    case 'first_marathon':
      return t(
        'achievements.about.firstMarathon',
        'Finish your first marathon.'
      );
    case 'first_workout':
      return t('achievements.about.firstWorkout', 'Log your first workout.');
    case 'first_step_goal':
      return t(
        'achievements.about.firstStepGoal',
        'Reach your step goal for the first time.'
      );
    case 'first_quest':
      return t(
        'achievements.about.firstQuest',
        'Complete your first weekly quest.'
      );
    case 'perfect_week':
      return t(
        'achievements.about.perfectWeek',
        'Complete every quest of one week.'
      );
    case 'comeback':
      return t(
        'achievements.about.comeback',
        'Be active again after two weeks or more away.'
      );
    case 'early_supporter':
      return t(
        'achievements.about.earlySupporter',
        'You were here before Achievements began. Thank you.'
      );
  }
}

/** A count behind a tiered badge, with its unit. */
export function badgeAmount(
  t: TFunction,
  id: AchievementTieredBadge,
  value: number,
  format: AchievementFormat
): string {
  const count = Math.floor(value);
  const number = format.number(count);
  switch (id) {
    case 'distance':
      return format.distance(value);
    case 'workouts':
      return t('achievements.amount.workouts', {
        count,
        number,
        defaultValue: '{{number}} workouts',
        defaultValue_one: '{{number}} workout',
        defaultValue_other: '{{number}} workouts',
      });
    case 'races':
      return t('achievements.amount.races', {
        count,
        number,
        defaultValue: '{{number}} races',
        defaultValue_one: '{{number}} race',
        defaultValue_other: '{{number}} races',
      });
    case 'active_weeks':
      return t('achievements.amount.weeks', {
        count,
        number,
        defaultValue: '{{number}} weeks',
        defaultValue_one: '{{number}} week',
        defaultValue_other: '{{number}} weeks',
      });
    case 'well_rested':
      return t('achievements.amount.nights', {
        count,
        number,
        defaultValue: '{{number}} nights',
        defaultValue_one: '{{number}} night',
        defaultValue_other: '{{number}} nights',
      });
    case 'days_logged':
      return t('achievements.amount.days', {
        count,
        number,
        defaultValue: '{{number}} days',
        defaultValue_one: '{{number}} day',
        defaultValue_other: '{{number}} days',
      });
    case 'records':
      return t('achievements.amount.records', {
        count,
        number,
        defaultValue: '{{number}} records',
        defaultValue_one: '{{number}} record',
        defaultValue_other: '{{number}} records',
      });
    case 'variety':
      return t('achievements.amount.activities', {
        count,
        number,
        defaultValue: '{{number}} activities',
        defaultValue_one: '{{number}} activity',
        defaultValue_other: '{{number}} activities',
      });
    case 'challenges':
      return t('achievements.amount.challenges', {
        count,
        number,
        defaultValue: '{{number}} challenges',
        defaultValue_one: '{{number}} challenge',
        defaultValue_other: '{{number}} challenges',
      });
  }
}

type Named = Pick<AchievementBadge, 'badge' | 'tier' | 'event'>;

/** An earned badge's own name; its tier is `earnedTier`. */
export const earnedName = (t: TFunction, b: Named): string =>
  b.event ? b.event.title : badgeName(t, b.badge as AchievementBadgeId);

export const earnedTier = (t: TFunction, b: Named): string | null =>
  !b.event && b.badge in ACHIEVEMENT_BADGE_TIERS
    ? tierName(t, achievementTierName(b.tier))
    : null;

export const earnedTitle = (t: TFunction, b: Named): string =>
  [earnedTier(t, b), earnedName(t, b)].filter(Boolean).join(' · ');

export function ruleName(t: TFunction, rule: DayPart['rule']): string {
  switch (rule) {
    case 'workout':
      return t('achievements.rule.workout', 'Workouts and cardio');
    case 'record':
      return t('achievements.rule.record', 'Personal record');
    case 'steps':
      return t('achievements.rule.steps', 'Step goal');
    case 'food':
      return t('achievements.rule.food', 'Food logged');
    case 'protein':
      return t('achievements.rule.protein', 'Protein goal');
    case 'water':
      return t('achievements.rule.water', 'Water goal');
    case 'sleep':
      return t('achievements.rule.sleep', 'Slept enough');
    case 'routine':
      return t('achievements.rule.routine', 'Routine ticked');
    case 'mood':
      return t('achievements.rule.mood', 'Mood logged');
    case 'mindfulness':
      return t('achievements.rule.mindfulness', 'Mindfulness');
  }
}

/** The numbers behind one line of a day's XP. */
export function partDetail(
  t: TFunction,
  part: DayPart,
  format: AchievementFormat
): string | null {
  const of = (value: string, target: string) =>
    t('achievements.ofTarget', '{{value}} of {{target}}', { value, target });
  const { value = 0, target = 0 } = part;
  switch (part.rule) {
    case 'workout':
      return t('achievements.minutes', '{{minutes}} min', {
        minutes: format.number(value),
      });
    case 'steps':
      return of(format.number(value), format.number(target));
    case 'protein':
      return of(
        `${format.number(value)} g`,
        `${format.number(Math.round(target))} g`
      );
    case 'water':
      return of(format.water(value), format.water(target));
    case 'sleep':
      return of(format.hours(value), format.hours(target));
    case 'record':
      return (part.records ?? [])
        .map((r) => {
          const best =
            r.kind === 'lift'
              ? format.weight(r.value)
              : r.kind === 'distance'
                ? format.distance(r.value / 1000)
                : format.pace(r.value);
          const name =
            r.name ??
            (r.kind === 'distance'
              ? t('achievements.record.distance', 'Longest distance')
              : t('achievements.record.pace', 'Best pace'));
          return `${name}: ${best}`;
        })
        .join(', ');
    default:
      return null;
  }
}

export function questName(
  t: TFunction,
  quest: Quest,
  format: AchievementFormat
): string {
  const number = format.number(quest.target);
  switch (quest.kind) {
    case 'active_days':
      return t(
        'achievements.quest.activeDays',
        'Be active on {{number}} days',
        { number }
      );
    case 'minutes':
      return t(
        'achievements.quest.minutes',
        'Work out for {{number}} minutes',
        { number }
      );
    case 'steps':
      return t('achievements.quest.steps', 'Walk {{number}} steps', {
        number,
      });
    case 'logged_days':
      return t('achievements.quest.loggedDays', 'Log food on {{number}} days', {
        number,
      });
    case 'sleep_nights':
      return t(
        'achievements.quest.sleepNights',
        'Sleep enough on {{number}} nights',
        { number }
      );
    case 'water_days':
      return t(
        'achievements.quest.waterDays',
        'Reach your water goal on {{number}} days',
        { number }
      );
    case 'wellbeing_days':
      return t(
        'achievements.quest.wellbeingDays',
        'Log mood, mindfulness or a routine on {{number}} days',
        { number }
      );
    default:
      return '';
  }
}

/** Progress of an event towards its target, with the unit. */
export function eventAmount(
  t: TFunction,
  goal: AwardEventGoal | string,
  progress: number,
  target: number,
  format: AchievementFormat
): string {
  const shown = Math.min(progress, target);
  if (goal === 'distance_km')
    return t('achievements.ofTarget', '{{value}} of {{target}}', {
      value: format.distance(shown),
      target: format.distance(target),
    });
  const values = {
    value: format.number(Math.floor(shown)),
    target: format.number(target),
  };
  switch (goal) {
    case 'active_days':
      return t('achievements.eventGoal.activeDays', {
        ...values,
        count: target,
        defaultValue: '{{value}} of {{target}} active days',
        defaultValue_one: '{{value}} of {{target}} active day',
        defaultValue_other: '{{value}} of {{target}} active days',
      });
    case 'workouts':
      return t('achievements.eventGoal.workouts', {
        ...values,
        count: target,
        defaultValue: '{{value}} of {{target}} workouts',
        defaultValue_one: '{{value}} of {{target}} workout',
        defaultValue_other: '{{value}} of {{target}} workouts',
      });
    case 'days_logged':
      return t('achievements.eventGoal.daysLogged', {
        ...values,
        count: target,
        defaultValue: '{{value}} of {{target}} days with food logged',
        defaultValue_one: '{{value}} of {{target}} day with food logged',
        defaultValue_other: '{{value}} of {{target}} days with food logged',
      });
    case 'sleep_nights':
      return t('achievements.eventGoal.sleepNights', {
        ...values,
        count: target,
        defaultValue: '{{value}} of {{target}} nights with enough sleep',
        defaultValue_one: '{{value}} of {{target}} night with enough sleep',
        defaultValue_other: '{{value}} of {{target}} nights with enough sleep',
      });
    case 'active_minutes':
      return t('achievements.eventGoal.activeMinutes', {
        ...values,
        count: target,
        defaultValue: '{{value}} of {{target}} workout minutes',
        defaultValue_one: '{{value}} of {{target}} workout minute',
        defaultValue_other: '{{value}} of {{target}} workout minutes',
      });
    case 'steps':
      return t('achievements.eventGoal.steps', {
        ...values,
        count: target,
        defaultValue: '{{value}} of {{target}} steps',
        defaultValue_one: '{{value}} of {{target}} step',
        defaultValue_other: '{{value}} of {{target}} steps',
      });
    default:
      return t('achievements.ofTarget', '{{value}} of {{target}}', values);
  }
}
