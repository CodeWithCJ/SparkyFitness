import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  achievementRules,
  addDays,
  type AchievementsOverview,
} from '@workspace/shared';
import { useAchievementFormat } from '../../hooks/useAchievementFormat';
import {
  useAchievementEvents,
  useAchievementHistory,
} from '../../hooks/useAchievements';
import { getAppLocale } from '../../localization';
import {
  partDetail,
  questName,
  ruleName,
  type DayPart,
  type Quest,
} from '../../utils/achievementCopy';
import { formatDate } from '../../utils/dateUtils';
import Icon, { type IconName } from '../Icon';
import EventBanner from './EventBanner';
import ProgressLine from './ProgressLine';
import { LoadFailed, Note, Rows, Section } from './Section';

const RULE_ICONS: Record<DayPart['rule'], IconName> = {
  workout: 'exercise',
  record: 'trophy',
  steps: 'footprints',
  food: 'food',
  protein: 'protein',
  water: 'water',
  sleep: 'sleep-bedtime',
  routine: 'check-in',
  mood: 'mood',
  mindfulness: 'wellness',
};
const QUEST_ICONS: Partial<Record<Quest['kind'], IconName>> = {
  active_days: 'calendar',
  minutes: 'exercise',
  steps: 'footprints',
  logged_days: 'food',
  sleep_nights: 'sleep-bedtime',
  water_days: 'water',
  wellbeing_days: 'mood',
};

/** How far back the day arrows go. */
const DAYS_BACK = 13;

const XpRow: React.FC<{
  icon: IconName;
  title: string;
  detail?: string | null;
  xp: number;
  earned: boolean;
  progress?: number;
}> = ({ icon, title, detail, xp, earned, progress }) => {
  const { t } = useTranslation();
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];
  return (
    <View className="flex-row items-center gap-3 py-3" accessible>
      <View className="h-9 w-9 items-center justify-center rounded-lg bg-raised">
        <Icon name={icon} size={18} color={accent} />
      </View>
      <View className="flex-1">
        <Text className="text-base text-text-primary">{title}</Text>
        {detail ? (
          <Text className="text-sm text-text-secondary">{detail}</Text>
        ) : null}
        {progress === undefined ? null : (
          <View className="mt-2">
            <ProgressLine fraction={progress} />
          </View>
        )}
      </View>
      <Text
        className={`text-base font-semibold ${
          earned ? 'text-icon-success' : 'text-text-muted'
        }`}
      >
        {earned
          ? t('achievements.xpEarned', { defaultValue: '+{{xp}} XP', xp })
          : t('achievements.xp', { defaultValue: '{{xp}} XP', xp })}
      </Text>
    </View>
  );
};

const DayArrow: React.FC<{
  icon: 'chevron-back' | 'chevron-forward';
  label: string;
  disabled: boolean;
  onPress: () => void;
}> = ({ icon, label, disabled, onPress }) => {
  const [text] = useCSSVariable(['--color-text-primary']) as [string];
  return (
    <Pressable
      className="h-11 w-11 items-center justify-center"
      style={{ opacity: disabled ? 0.3 : 1 }}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessibilityLabel={label}
    >
      <Icon name={icon} size={18} color={text} />
    </Pressable>
  );
};

const TodayTab: React.FC<{ overview: AchievementsOverview }> = ({
  overview,
}) => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const today = overview.today.day;
  const [back, setBack] = useState(0);
  const day = addDays(today, -back);
  const history = useAchievementHistory(addDays(today, -DAYS_BACK), today);
  const events = useAchievementEvents();
  const shown =
    back === 0 ? overview.today : history.data?.days.find((d) => d.day === day);
  const canGoBack =
    back < DAYS_BACK && overview.start_day !== null && day > overview.start_day;
  const limit = achievementRules().dailyCap;
  // An earlier day is unknown, not empty, until the history has answered.
  const unknown = back > 0 && !history.data;
  return (
    <>
      {(events.data?.events ?? [])
        .filter((event) => event.state === 'running')
        .map((event) => (
          <EventBanner key={event.id} event={event} today={today} />
        ))}
      <View className="mb-5">
        <View className="flex-row items-center">
          <DayArrow
            icon="chevron-back"
            label={t('achievements.today.previous', {
              defaultValue: 'Previous day',
            })}
            disabled={!canGoBack}
            onPress={() => setBack(back + 1)}
          />
          <Text className="text-base font-semibold text-text-primary">
            {back === 0
              ? t('achievements.today.title', { defaultValue: 'Today' })
              : formatDate(day, getAppLocale())}
          </Text>
          <DayArrow
            icon="chevron-forward"
            label={t('achievements.today.next', { defaultValue: 'Next day' })}
            disabled={back === 0}
            onPress={() => setBack(back - 1)}
          />
          <Text className="flex-1 text-right text-sm text-text-secondary">
            {unknown
              ? null
              : t('achievements.today.limit', {
                  defaultValue: '{{xp}} of up to {{limit}} XP',
                  xp: shown?.xp ?? 0,
                  limit,
                })}
          </Text>
        </View>
        <Rows>
          {unknown ? (
            history.isError ? (
              <LoadFailed onRetry={() => void history.refetch()} />
            ) : (
              <ActivityIndicator className="my-4" />
            )
          ) : shown && (shown.parts.length > 0 || shown.quest_xp > 0) ? (
            [
              ...shown.parts.map((part) => (
                <XpRow
                  key={part.rule}
                  icon={RULE_ICONS[part.rule]}
                  title={ruleName(t, part.rule)}
                  detail={partDetail(t, part, format)}
                  xp={part.xp}
                  earned
                />
              )),
              shown.quest_xp > 0 ? (
                <XpRow
                  key="quests"
                  icon="sparkles"
                  title={t('achievements.today.quests', {
                    defaultValue: 'Weekly quests',
                  })}
                  xp={shown.quest_xp}
                  earned
                />
              ) : null,
            ]
          ) : (
            <Note>
              {back === 0
                ? t('achievements.today.empty', {
                    defaultValue:
                      'No XP yet today. Whatever you log or sync counts by itself, usually within a minute or two.',
                  })
                : t('achievements.today.emptyPast', {
                    defaultValue: 'No XP on this day.',
                  })}
            </Note>
          )}
        </Rows>
        {shown?.capped ? (
          <Text className="mt-2 text-sm text-text-secondary">
            {t('achievements.today.capped', {
              defaultValue: 'You reached the daily limit of {{limit}} XP.',
              limit,
            })}
          </Text>
        ) : null}
      </View>
      <Section
        title={t('achievements.quests.title', {
          defaultValue: 'Your quests this week',
        })}
        hint={t('achievements.quests.hint', {
          defaultValue:
            'Set from your last 4 weeks. A new set starts every Monday.',
        })}
      >
        <Rows>
          {overview.week.quests.length > 0 ? (
            overview.week.quests.map((quest) => (
              <XpRow
                key={quest.kind}
                icon={QUEST_ICONS[quest.kind] ?? 'sparkles'}
                title={questName(t, quest, format)}
                detail={t('achievements.ofTarget', {
                  defaultValue: '{{value}} of {{target}}',
                  value: format.number(quest.progress),
                  target: format.number(quest.target),
                })}
                xp={quest.xp}
                earned={quest.completedOn !== null}
                progress={quest.progress / quest.target}
              />
            ))
          ) : (
            <Note>
              {t('achievements.quests.empty', {
                defaultValue: 'Your first quests start on Monday.',
              })}
            </Note>
          )}
        </Rows>
      </Section>
    </>
  );
};

export default TodayTab;
