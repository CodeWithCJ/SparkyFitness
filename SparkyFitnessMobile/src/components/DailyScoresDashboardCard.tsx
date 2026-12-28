import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { DailyScoresResponse } from '@workspace/shared';

import Icon from './Icon';
import ProgressRing from './ProgressRing';
import { formatLocalizedNumber } from '../localization';
import { useDailyScores } from '../hooks/useDailyScores';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useDiaryDateStore } from '../stores/diaryDateStore';
import {
  DAILY_SCORE_COLOR_VARS,
  recoverySubLabel,
  sleepSubLabel,
  strainSubLabel,
} from '../utils/dailyScoreCopy';
import type { RootStackParamList, TabParamList } from '../types/navigation';

const RING_SIZE = 84;
const RING_STROKE = 9;

export type DailyScoresDashboardCardNavigation = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList, 'Dashboard'>,
  NativeStackNavigationProp<RootStackParamList>
>;

interface DailyScoresViewProps {
  scores: DailyScoresResponse;
  onPressDetails?: () => void;
}

/** Draws a response; split from the card so it can be tested without the query. */
export const DailyScoresView: React.FC<DailyScoresViewProps> = ({
  scores,
  onPressDetails,
}) => {
  const { t } = useTranslation();
  const ringTrack = useCSSVariable('--color-progress-track') as string;
  const accentPrimary = useCSSVariable('--color-accent-primary') as string;
  const recoveryColor = useCSSVariable(
    DAILY_SCORE_COLOR_VARS.recovery
  ) as string;
  const strainColor = useCSSVariable(DAILY_SCORE_COLOR_VARS.strain) as string;
  const sleepColor = useCSSVariable(DAILY_SCORE_COLOR_VARS.sleep) as string;
  const { recovery, strain, sleep } = scores;

  const rings = [
    {
      key: 'recovery',
      label: t('dailyScores.recovery', { defaultValue: 'Recovery' }),
      value: recovery.score,
      color: recoveryColor,
      sub: recoverySubLabel(t, recovery),
    },
    {
      key: 'strain',
      label: t('dailyScores.strain', { defaultValue: 'Strain' }),
      value: strain.score,
      color: strainColor,
      sub: strainSubLabel(t, strain),
    },
    {
      key: 'sleep',
      label: t('dailyScores.sleep', { defaultValue: 'Sleep' }),
      value: sleep.score,
      color: sleepColor,
      sub: sleepSubLabel(t, sleep),
    },
  ];

  return (
    <TouchableOpacity
      testID="daily-scores-dashboard-card"
      onPress={onPressDetails}
      disabled={!onPressDetails}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={t('dailyScores.openA11y', {
        defaultValue: 'Open daily scores',
      })}
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
    >
      <View className="flex-row items-center justify-between mb-3">
        <Text className="font-bold text-text-secondary">
          {t('dailyScores.title', { defaultValue: 'Daily Scores' })}
        </Text>
        <View className="flex-row items-center">
          <Text className="text-accent-primary font-medium">
            {t('trainingLoadCard.details', { defaultValue: 'Details' })}
          </Text>
          <Icon
            name="chevron-forward"
            size={14}
            color={accentPrimary}
            style={{ marginLeft: 2 }}
          />
        </View>
      </View>

      <View className="flex-row justify-between">
        {rings.map((ring) => (
          <View key={ring.key} className="items-center flex-1">
            <View
              accessible
              accessibilityLabel={`${ring.label}: ${
                ring.value === null ? ring.sub : Math.round(ring.value)
              }`}
              style={{ width: RING_SIZE, height: RING_SIZE }}
              className="items-center justify-center"
            >
              <ProgressRing
                progress={ring.value === null ? 0 : ring.value / 100}
                size={RING_SIZE}
                strokeWidth={RING_STROKE}
                color={ring.color}
                backgroundColor={ringTrack}
              />
              <View className="absolute">
                <Text className="text-text-primary text-2xl font-bold">
                  {ring.value === null
                    ? '–'
                    : formatLocalizedNumber(Math.round(ring.value))}
                </Text>
              </View>
            </View>
            <Text className="text-text-primary text-sm font-medium mt-1">
              {ring.label}
            </Text>
            <Text className="text-text-secondary text-xs text-center">
              {ring.sub}
            </Text>
          </View>
        ))}
      </View>

      <Text className="text-text-muted text-xs mt-3">
        {t('dailyScores.disclaimer', {
          defaultValue:
            'Each score is measured against your own history. A guide, not a medical measurement.',
        })}
      </Text>
    </TouchableOpacity>
  );
};

interface DailyScoresDashboardCardProps {
  navigation?: DailyScoresDashboardCardNavigation;
}

/**
 * The Dashboard's Recovery, Strain and Sleep rings for the day the Dashboard
 * shows, so going back a day there shows that day's scores. A failed first
 * request says so; while it loads nothing is drawn, so the card does not flash.
 */
const DailyScoresDashboardCard: React.FC<DailyScoresDashboardCardProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const visible = useAppPreferencesStore((s) => s.dailyScoresCardVisible);
  const date = useDiaryDateStore((s) => s.selectedDate);
  const { scores, isError } = useDailyScores(date, visible);

  if (!scores && isError) {
    return (
      <View
        testID="daily-scores-dashboard-card-error"
        className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
      >
        <Text className="font-bold text-text-secondary">
          {t('dailyScores.title', { defaultValue: 'Daily Scores' })}
        </Text>
        <Text className="text-text-secondary text-sm mt-1">
          {t('dailyScores.loadFailed', {
            defaultValue: 'Could not load your daily scores.',
          })}
        </Text>
      </View>
    );
  }
  if (!scores) return null;
  return (
    <DailyScoresView
      scores={scores}
      onPressDetails={
        navigation
          ? () => navigation.navigate('DailyScoresDetail', { date })
          : undefined
      }
    />
  );
};

export default DailyScoresDashboardCard;
