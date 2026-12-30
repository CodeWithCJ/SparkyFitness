import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  achievementRules,
  addDays,
  type AchievementsOverview,
} from '@workspace/shared';
import { useAchievementFormat } from '../../hooks/useAchievementFormat';
import { getAppLocale } from '../../localization';
import { rankName } from '../../utils/achievementCopy';
import { formatDate } from '../../utils/dateUtils';
import Icon from '../Icon';
import LevelRing from './LevelRing';

const CARD = 'mb-3 rounded-xl bg-surface p-4 shadow-sm';

/** The level, and how far the next one is. */
export const LevelPanel: React.FC<{
  overview: AchievementsOverview;
  onShare: () => void;
}> = ({ overview, onShare }) => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];
  const { level, total_xp } = overview;
  const missing = format.number(level.nextXp - total_xp);
  return (
    <View className={CARD}>
      <View className="flex-row items-center gap-4">
        <LevelRing overview={overview} size={84} />
        <View className="flex-1">
          <Text className="text-2xl font-bold text-text-primary">
            {rankName(t, level.rank)}
          </Text>
          <Text className="text-sm text-text-secondary">
            {t('achievements.totalXp', {
              defaultValue: '{{xp}} XP in total',
              xp: format.number(total_xp),
            })}
          </Text>
          {level.stars > 0 ? (
            <Text className="text-sm text-text-primary">
              {t('achievements.stars', {
                count: level.stars,
                defaultValue: '{{count}} stars',
                defaultValue_one: '{{count}} star',
                defaultValue_other: '{{count}} stars',
              })}
            </Text>
          ) : null}
          <Text className="mt-1 text-sm text-text-secondary">
            {level.level < 50
              ? t('achievements.toNextLevel', {
                  defaultValue: '{{xp}} XP to level {{level}}',
                  xp: missing,
                  level: level.level + 1,
                })
              : t('achievements.toNextStar', {
                  defaultValue: '{{xp}} XP to the next star',
                  xp: missing,
                })}
          </Text>
        </View>
        <Pressable
          className="h-11 w-11 items-center justify-center"
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
          hitSlop={8}
          onPress={onShare}
          accessibilityRole="button"
          accessibilityLabel={t('achievements.shareLevel', {
            defaultValue: 'Share your level',
          })}
        >
          <Icon name="share" size={22} color={accent} />
        </Pressable>
      </View>
    </View>
  );
};

/** Weeks in a row with enough active days, and this week's days. */
export const StreakPanel: React.FC<{ overview: AchievementsOverview }> = ({
  overview,
}) => {
  const { t } = useTranslation();
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];
  const { streak, week } = overview;
  const missing = achievementRules().week.activeDays - week.active_days;
  const weekday = new Intl.DateTimeFormat(getAppLocale(), {
    weekday: 'narrow',
    timeZone: 'UTC',
  });
  return (
    <View className={CARD}>
      <View className="flex-row items-center gap-3">
        <Icon name="exercise" size={26} color={accent} />
        <Text className="flex-1 text-lg font-semibold text-text-primary">
          {t('achievements.streak.weeks', {
            count: streak.weeks,
            defaultValue: '{{count}} weeks',
            defaultValue_one: '{{count}} week',
            defaultValue_other: '{{count}} weeks',
          })}{' '}
          <Text className="text-sm font-normal text-text-secondary">
            {t('achievements.streak.label', {
              defaultValue: 'active in a row',
            })}
          </Text>
        </Text>
      </View>
      <View className="mt-3 flex-row gap-1.5">
        {Array.from({ length: 7 }, (_, i) => {
          const day = addDays(week.week_start, i);
          const active = week.active_on.includes(day);
          const label = { day: formatDate(day, getAppLocale()) };
          return (
            <View
              key={day}
              className="flex-1 items-center gap-1"
              accessible
              accessibilityLabel={
                active
                  ? t('achievements.streak.dayActive', {
                      defaultValue: '{{day}}: active',
                      ...label,
                    })
                  : t('achievements.streak.dayOpen', {
                      defaultValue: '{{day}}: not active',
                      ...label,
                    })
              }
            >
              <View
                className={`h-8 w-full items-center justify-center rounded-md ${
                  active ? 'bg-accent-fill' : 'bg-raised'
                }`}
              >
                {active ? (
                  <Icon name="checkmark" size={16} color="#fff" />
                ) : null}
              </View>
              <Text className="text-xs text-text-muted">
                {weekday.format(new Date(`${day}T00:00:00Z`))}
              </Text>
            </View>
          );
        })}
      </View>
      <Text className="mt-3 text-sm text-text-secondary">
        {missing > 0
          ? t('achievements.streak.missing', {
              count: missing,
              defaultValue:
                '{{count}} more active days make this an active week.',
              defaultValue_one:
                '{{count}} more active day makes this an active week.',
              defaultValue_other:
                '{{count}} more active days make this an active week.',
            })
          : t('achievements.streak.done', {
              defaultValue: 'This is an active week. Rest days are part of it.',
            })}
        {streak.passes > 0
          ? ` ${t('achievements.streak.passes', {
              count: streak.passes,
              defaultValue:
                'You have {{count}} rest weeks saved for illness or holidays.',
              defaultValue_one:
                'You have {{count}} rest week saved for illness or holidays.',
              defaultValue_other:
                'You have {{count}} rest weeks saved for illness or holidays.',
            })}`
          : ''}
      </Text>
    </View>
  );
};
