import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import {
  AWARD_EVENT_COLOR_HEX,
  daysBetween,
  type AchievementEvent,
} from '@workspace/shared';
import { useAchievementFormat } from '../../hooks/useAchievementFormat';
import { eventAmount } from '../../utils/achievementCopy';
import BadgeArt from './BadgeArt';
import ProgressLine from './ProgressLine';

/** A running event, with its progress and the days left. */
const EventBanner: React.FC<{ event: AchievementEvent; today: string }> = ({
  event,
  today,
}) => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const left = daysBetween(today, event.ends);
  const color = AWARD_EVENT_COLOR_HEX[event.color];
  return (
    <View
      className="mb-4 flex-row items-center gap-4 rounded-xl bg-surface p-4 shadow-sm"
      style={{ borderLeftWidth: 4, borderLeftColor: color }}
    >
      <BadgeArt
        badge={event.id}
        tier={1}
        event={event}
        locked={event.earned_on === null}
        size={72}
      />
      <View className="flex-1 gap-1.5">
        <Text className="text-base font-semibold text-text-primary">
          {event.title}
        </Text>
        <Text className="text-sm text-text-secondary">{event.description}</Text>
        <ProgressLine fraction={event.progress / event.target} color={color} />
        <View className="flex-row flex-wrap justify-between gap-x-3">
          <Text className="text-sm text-text-primary">
            {event.earned_on
              ? t('achievements.events.earned', {
                  defaultValue: 'Badge earned',
                })
              : eventAmount(
                  t,
                  event.goal,
                  event.progress,
                  event.target,
                  format
                )}
          </Text>
          <Text className="text-sm text-text-muted">
            {left === 0
              ? t('achievements.events.lastDay', { defaultValue: 'Last day' })
              : t('achievements.events.daysLeft', {
                  count: left,
                  defaultValue: '{{count}} days left',
                  defaultValue_one: '{{count}} day left',
                  defaultValue_other: '{{count}} days left',
                })}
          </Text>
        </View>
      </View>
    </View>
  );
};

export default EventBanner;
