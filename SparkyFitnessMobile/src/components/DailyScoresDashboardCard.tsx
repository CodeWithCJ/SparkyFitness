import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useCSSVariable } from 'uniwind';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  dailyScoreStage,
  sourceDisplayName,
  type DailyScoresResponse,
} from '@workspace/shared';

import Icon from './Icon';
import DailyScoreSummary from './DailyScoreSummary';
import { RecoveryScoreMetrics } from './DailyScoreMetrics';
import { formatLocalizedNumber } from '../localization';
import { useDailyScores } from '../hooks/useDailyScores';
import { useMorningRecovery } from '../hooks/useMorningRecovery';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useDiaryDateStore } from '../stores/diaryDateStore';
import {
  DAILY_SCORE_COLOR_VARS,
  morningRecoveryScore,
  morningFallbackReason,
  morningRecoverySubLabel,
  recoverySubLabel,
  recoveryTitle,
  shouldShowWeeklyRecovery,
  sleepAssessment,
  strainSubLabel,
  type DailyScoreTone,
} from '../utils/dailyScoreCopy';
import type { RootStackParamList, TabParamList } from '../types/navigation';

export type DailyScoresDashboardCardNavigation = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList, 'Dashboard'>,
  NativeStackNavigationProp<RootStackParamList>
>;

interface DailyScoresViewProps {
  scores: DailyScoresResponse;
  morning: ReturnType<typeof useMorningRecovery>;
  onPressDetails?: (tone?: DailyScoreTone) => void;
}

/** Draws a response; split from the card so it can be tested without the query. */
export const DailyScoresView: React.FC<DailyScoresViewProps> = ({
  scores,
  morning,
  onPressDetails,
}) => {
  const { t } = useTranslation();
  const accentPrimary = useCSSVariable('--color-accent-primary') as string;
  const recoveryColor = useCSSVariable(
    DAILY_SCORE_COLOR_VARS.recovery
  ) as string;
  const strainColor = useCSSVariable(DAILY_SCORE_COLOR_VARS.strain) as string;
  const sleepColor = useCSSVariable(DAILY_SCORE_COLOR_VARS.sleep) as string;
  const { recovery, strain, sleep } = scores;
  const morningDay =
    morning.isFuture || morning.isUnsupported
      ? undefined
      : morning.rows?.find((row) => row.date === scores.date);
  const useLegacyRecovery = shouldShowWeeklyRecovery(
    recovery.score,
    morningDay,
    morning
  );
  const fallbackReason = useLegacyRecovery
    ? morningFallbackReason(t, morningDay)
    : undefined;
  const morningScore = morningRecoveryScore(morningDay);
  const morningLabel = morningRecoverySubLabel(t, morningDay, morning);

  const sleepSource =
    sleep.score === null
      ? null
      : sleep.scoreSource === 'device'
        ? sleep.source
          ? sourceDisplayName(sleep.source)
          : t('dailyScores.device', { defaultValue: 'Your device' })
        : t('dailyScores.sparkyScore', { defaultValue: 'Sparky score' });

  const { width, fontScale } = useWindowDimensions();
  const [contentWidth, setContentWidth] = useState(0);
  const availableWidth = contentWidth || Math.min(width - 48, 380);
  const inline = availableWidth / fontScale >= 252;
  const cards = [
    {
      key: 'recovery',
      label: recoveryTitle(t, useLegacyRecovery),
      value: useLegacyRecovery ? recovery.score : morningScore,
      color: recoveryColor,
      surface: 'bg-daily-score-recovery-surface',
      sub: useLegacyRecovery
        ? recoverySubLabel(t, recovery)
        : morningDay?.morning.state === 'provisional' && morningScore !== null
          ? t('dailyScores.morningProvisionalAssessment', {
              defaultValue: '{{assessment}} · Provisional',
              assessment: morningLabel,
            })
          : morningLabel,
    },
    {
      key: 'strain',
      label: t('dailyScores.strain', { defaultValue: 'Strain' }),
      value: strain.score,
      color: strainColor,
      surface: 'bg-daily-score-strain-surface',
      sub: strainSubLabel(t, strain),
    },
    {
      key: 'sleep',
      label: t('dailyScores.sleep', { defaultValue: 'Sleep' }),
      value: sleep.score,
      color: sleepColor,
      surface: 'bg-daily-score-sleep-surface',
      sub: sleepAssessment(t, sleep.score),
    },
  ] as const;

  return (
    <View
      testID="daily-scores-dashboard-card"
      onLayout={(event) =>
        setContentWidth(Math.max(0, event.nativeEvent.layout.width - 26))
      }
      className="mb-3 rounded-2xl border border-border-subtle bg-surface px-3 py-2"
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text
          className="min-w-0 flex-1 text-base font-semibold text-text-primary"
          accessibilityRole="header"
        >
          {t('dailyScores.title', { defaultValue: 'Daily Scores' })}
        </Text>
        <TouchableOpacity
          testID="daily-scores-open-details"
          activeOpacity={0.7}
          onPress={onPressDetails ? () => onPressDetails() : undefined}
          disabled={!onPressDetails}
          accessibilityRole="button"
          accessibilityLabel={t('dailyScores.openA11y', {
            defaultValue: 'Open daily scores',
          })}
          className="min-h-11 flex-row items-center gap-1 px-2"
        >
          <Text className="font-medium text-accent-primary">
            {t('trainingLoadCard.details', { defaultValue: 'Details' })}
          </Text>
          <Icon name="chevron-forward" size={14} color={accentPrimary} />
        </TouchableOpacity>
      </View>

      <View className={inline ? 'flex-row gap-1' : 'gap-1'}>
        {cards.map((card) => {
          const source = card.key === 'sleep' ? sleepSource : null;
          const stage =
            card.key === 'recovery' && useLegacyRecovery
              ? null
              : dailyScoreStage(card.value, card.key);
          const stageText =
            stage === null
              ? ''
              : `${formatLocalizedNumber(stage)}/${formatLocalizedNumber(5)}`;
          const stageDescription =
            stage === null
              ? ''
              : t('dailyScores.stageOutOfFive', {
                  defaultValue: 'Level {{stage}} of 5',
                  stage: formatLocalizedNumber(stage),
                });
          return (
            <TouchableOpacity
              key={card.key}
              testID={`daily-score-card-${card.key}`}
              activeOpacity={0.7}
              onPress={
                onPressDetails ? () => onPressDetails(card.key) : undefined
              }
              disabled={!onPressDetails}
              accessibilityRole={onPressDetails ? 'button' : undefined}
              accessibilityLabel={t('dailyScores.openScore', {
                defaultValue: 'Open {{title}} details',
                title: card.label,
              })}
              accessibilityValue={{
                text:
                  card.value === null
                    ? card.sub
                    : [
                        t('dailyScores.scoreOutOf100', {
                          defaultValue: '{{score}} out of 100',
                          score: formatLocalizedNumber(Math.round(card.value)),
                        }),
                        card.sub,
                        stageDescription,
                        source,
                      ]
                        .filter(Boolean)
                        .join(', '),
              }}
              className={`min-h-11 min-w-0 rounded-xl border border-border-subtle px-1.5 py-2.5 ${card.surface} ${inline ? 'flex-1' : ''}`}
            >
              <DailyScoreSummary
                title={
                  inline && card.key === 'recovery' && !useLegacyRecovery
                    ? t('dailyScores.recovery', { defaultValue: 'Recovery' })
                    : card.label
                }
                value={card.value}
                status={card.sub}
                color={card.color}
                tone={card.key}
                vertical={inline}
                navigable={!inline && Boolean(onPressDetails)}
              />
              {source && (
                <Text
                  className={`mt-1 text-xs text-text-secondary ${inline ? 'text-center' : ''}`}
                >
                  {source}
                </Text>
              )}
              {stage !== null && (
                <View
                  importantForAccessibility="no-hide-descendants"
                  accessibilityElementsHidden
                  className="mt-auto flex-row flex-wrap items-center justify-center gap-1 pt-1.5"
                >
                  <View className="flex-row gap-0.5">
                    {[1, 2, 3, 4, 5].map((segment) => (
                      <View
                        key={segment}
                        className="h-1 w-2 rounded-full"
                        style={{
                          backgroundColor: card.color,
                          opacity: segment <= stage ? 1 : 0.2,
                        }}
                      />
                    ))}
                  </View>
                  <Text className="text-xs tabular-nums text-text-secondary">
                    {stageText}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </View>
      {fallbackReason && (
        <Text className="mt-2 text-xs text-text-secondary">
          {fallbackReason}
        </Text>
      )}
      <RecoveryScoreMetrics
        day={morningDay}
        availableWidth={availableWidth}
        onOpen={onPressDetails ? () => onPressDetails('recovery') : undefined}
      />
      <Text className="mt-1 text-xs text-text-secondary">
        {t('dailyScores.disclaimer', {
          defaultValue:
            'Each score is measured against your own history. A guide, not a medical measurement.',
        })}
      </Text>
    </View>
  );
};

/**
 * The card's outline with empty rings while the first answer loads, about the
 * size of the loaded card so what is below it moves little.
 */
const DailyScoresPlaceholder: React.FC = () => {
  const { t } = useTranslation();
  const track = useCSSVariable('--color-progress-track') as string;
  const { width, fontScale } = useWindowDimensions();
  const inline = Math.min(width - 48, 380) / fontScale >= 252;
  const ringSize = Math.round((inline ? 66 : 54) * Math.max(1, fontScale));
  const cards = [
    {
      key: 'recovery',
      label: t('dailyScores.recovery', { defaultValue: 'Recovery' }),
      surface: 'bg-daily-score-recovery-surface',
    },
    {
      key: 'strain',
      label: t('dailyScores.strain', { defaultValue: 'Strain' }),
      surface: 'bg-daily-score-strain-surface',
    },
    {
      key: 'sleep',
      label: t('dailyScores.sleep', { defaultValue: 'Sleep' }),
      surface: 'bg-daily-score-sleep-surface',
    },
  ];
  return (
    <View
      testID="daily-scores-dashboard-card-loading"
      accessible
      accessibilityLabel={`${t('dailyScores.title', {
        defaultValue: 'Daily Scores',
      })}, ${t('common.loading', { defaultValue: 'Loading...' })}`}
      accessibilityState={{ busy: true }}
      className="mb-3 rounded-2xl border border-border-subtle bg-surface px-3 py-2"
    >
      <View className="min-h-11 justify-center">
        <Text className="text-base font-semibold text-text-primary">
          {t('dailyScores.title', { defaultValue: 'Daily Scores' })}
        </Text>
      </View>
      <View className={inline ? 'flex-row gap-1' : 'gap-1'}>
        {cards.map((card) => (
          <View
            key={card.key}
            className={`min-w-0 rounded-xl border border-border-subtle px-1.5 py-2.5 ${card.surface} ${inline ? 'flex-1 items-center gap-1.5' : 'flex-row items-center gap-3'}`}
          >
            <View
              style={{
                width: ringSize,
                height: ringSize,
                borderRadius: ringSize / 2,
                borderWidth: inline ? 6 : 5,
                borderColor: track,
              }}
            />
            <View className="min-w-0 shrink gap-0.5">
              <Text
                numberOfLines={1}
                className={`font-semibold text-text-primary ${inline ? 'text-center text-sm' : ''}`}
              >
                {card.label}
              </Text>
              {/* Holds the line the assessment will take. */}
              <Text className="text-xs leading-snug"> </Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
};

interface DailyScoresDashboardCardProps {
  navigation?: DailyScoresDashboardCardNavigation;
}

/**
 * The Dashboard's Recovery, Strain and Sleep rings for the day the Dashboard
 * shows, so going back a day there shows that day's scores. A failed first
 * request says so; while it loads, empty rings hold the card's place.
 */
const DailyScoresDashboardCard: React.FC<DailyScoresDashboardCardProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const visible = useAppPreferencesStore((s) => s.dailyScoresCardVisible);
  const date = useDiaryDateStore((s) => s.selectedDate);
  const { scores, isLoading, isError } = useDailyScores(date, visible);
  const morning = useMorningRecovery(date, 7, visible);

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
  if (!scores) return isLoading ? <DailyScoresPlaceholder /> : null;
  return (
    <DailyScoresView
      scores={scores}
      morning={morning}
      onPressDetails={
        navigation
          ? (initialTab) =>
              navigation.navigate(
                'DailyScoresDetail',
                initialTab ? { date, initialTab } : { date }
              )
          : undefined
      }
    />
  );
};

export default DailyScoresDashboardCard;
