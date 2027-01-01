import React from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';
import {
  ACHIEVEMENT_BADGE_SHAPE,
  ACHIEVEMENT_BADGE_TIERS,
  ACHIEVEMENT_SINGLE_COLOR,
  ACHIEVEMENT_TIER_COLORS,
  AWARD_EVENT_COLOR_HEX,
  achievementTierName,
  type AchievementBadgeId,
  type AwardBadgeEvent,
  type AwardEventIcon,
} from '@workspace/shared';
import Icon, { type IconName } from '../Icon';

const BADGE_ICONS: Record<AchievementBadgeId, IconName> = {
  workouts: 'exercise-weights',
  distance: 'exercise-running-filled',
  active_weeks: 'calendar',
  well_rested: 'meal-dinner',
  days_logged: 'journal',
  records: 'trophy',
  variety: 'shapes',
  challenges: 'people',
  races: 'timer',
  first_half_marathon: 'location',
  first_marathon: 'trophy',
  first_workout: 'medal',
  first_step_goal: 'footprints',
  first_quest: 'check-in',
  perfect_week: 'star',
  comeback: 'arrow-undo',
  early_supporter: 'handshake',
};

const EVENT_ICONS: Record<AwardEventIcon, IconName> = {
  star: 'star',
  gift: 'whats-new',
  sparkles: 'sparkles',
  snowflake: 'snowflake',
  sun: 'meal-lunch',
  flower: 'flower',
  leaf: 'wellness-filled',
  heart: 'like-filled',
  trophy: 'trophy',
  medal: 'medal',
  mountain: 'mountain',
  footprints: 'footprints',
};

interface BadgeArtProps {
  badge: string;
  tier: number;
  event?: AwardBadgeEvent | null;
  /** Not earned: an outline in the page's own grey. */
  locked?: boolean;
  /** Height in points. */
  size?: number;
}

/** A badge's picture. Its name is always written next to it. */
const BadgeArt: React.FC<BadgeArtProps> = ({
  badge,
  tier,
  event,
  locked = false,
  size = 80,
}) => {
  const [raised, border, muted] = useCSSVariable([
    '--color-raised',
    '--color-border-subtle',
    '--color-text-muted',
  ]) as [string, string, string];
  const icon = event
    ? EVENT_ICONS[event.icon]
    : ((BADGE_ICONS as Partial<Record<string, IconName>>)[badge] ?? 'medal');
  const color = event
    ? AWARD_EVENT_COLOR_HEX[event.color]
    : badge in ACHIEVEMENT_BADGE_TIERS
      ? ACHIEVEMENT_TIER_COLORS[achievementTierName(tier)]
      : ACHIEVEMENT_SINGLE_COLOR;
  const width = (size * 100) / 108;
  return (
    <View
      style={{ width, height: size }}
      className="items-center justify-center"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg
        width={width}
        height={size}
        viewBox="0 0 100 108"
        style={{ position: 'absolute' }}
      >
        <Path
          d={ACHIEVEMENT_BADGE_SHAPE}
          fill={locked ? raised : color}
          stroke={locked ? border : undefined}
          strokeWidth={locked ? 2 : 0}
        />
        {locked ? null : (
          <Path
            d={ACHIEVEMENT_BADGE_SHAPE}
            fill="none"
            stroke="#fff"
            strokeOpacity={0.45}
            strokeWidth={3}
            transform="translate(9 9.7) scale(.82)"
          />
        )}
      </Svg>
      <Icon name={icon} size={size * 0.4} color={locked ? muted : '#fff'} />
    </View>
  );
};

export default BadgeArt;
