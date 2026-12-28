import React, { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AccessibilityInfo,
  Linking,
  ScrollView,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  READINESS_WEIGHTS,
  sourceDisplayName,
  type RecoveryScore,
} from '@workspace/shared';

import Icon, { type IconName } from '../components/Icon';
import DailyScoreSummary from '../components/DailyScoreSummary';
import { RecoveryScoreMetrics } from '../components/DailyScoreMetrics';
import SegmentedControl, { type Segment } from '../components/SegmentedControl';
import StatusView from '../components/StatusView';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useDailyScores } from '../hooks/useDailyScores';
import { useDailyScoresRange } from '../hooks/useDailyScoresRange';
import { useMorningRecovery } from '../hooks/useMorningRecovery';
import { usePreferences } from '../hooks/usePreferences';
import DailyScoreTrendChart, {
  type DailyScoreTrendRange,
} from '../components/DailyScoreTrendChart';
import RecoveryVitalHistory from '../components/RecoveryVitalHistory';
import { useToday } from '../hooks/useDeviceClock';
import { formatDate, formatDateLabel } from '../utils/dateUtils';
import { formatDateToTimeLabel } from '../utils/entryTimeDisplay';
import { formatLocalizedNumber, useAppLocale } from '../localization';
import {
  DAILY_SCORE_COLOR_VARS,
  morningRecoveryScore,
  morningRecoveryHistoryLabel,
  morningFallbackReason,
  morningRecoverySubLabel,
  recoverySubLabel,
  recoveryTitle,
  shouldShowWeeklyRecovery,
  sleepAssessment,
  strainSubLabel,
  weeklyRecoveryWarning,
  type DailyScoreTone,
} from '../utils/dailyScoreCopy';
import type { RootStackScreenProps } from '../types/navigation';

type DailyScoresDetailScreenProps = RootStackScreenProps<'DailyScoresDetail'>;

const DOCS_URL =
  'https://codewithcj.github.io/SparkyFitness/features/daily-scores';

interface BarRowProps {
  color: string;
  icon: IconName;
  label: string;
  hint?: string;
  valueText: string;
  percent: number;
  explain: string;
}

const BarRow: React.FC<BarRowProps> = ({
  color,
  icon,
  label,
  hint,
  valueText,
  percent,
  explain,
}) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const [expanded, setExpanded] = useState(false);
  return (
    <View className="mb-2">
      <TouchableOpacity
        onPress={() => setExpanded(!expanded)}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        className="min-h-11 flex-row flex-wrap items-center justify-between gap-2"
      >
        <View className="flex-row items-center flex-1 flex-wrap gap-1.5">
          <Icon name={icon} size={16} color={color} />
          <Text className="text-text-primary text-sm font-semibold">
            {label}
          </Text>
          {hint ? (
            <Text className="text-text-muted text-xs">{hint}</Text>
          ) : null}
        </View>
        <View className="flex-row items-center gap-1.5">
          <Text className="text-text-primary text-sm font-semibold tabular-nums">
            {valueText}
          </Text>
          <Icon
            name={expanded ? 'chevron-down' : 'chevron-forward'}
            size={13}
            color={color}
          />
        </View>
      </TouchableOpacity>
      <View className="h-1 overflow-hidden rounded-full bg-progress-track">
        <View
          className="h-full rounded-full"
          style={{ width: `${clamped}%`, backgroundColor: color }}
        />
      </View>
      {expanded ? (
        <Text className="mt-2 text-sm leading-snug text-text-secondary">
          {explain}
        </Text>
      ) : null}
    </View>
  );
};

interface HeroBannerProps {
  color: string;
  tone: DailyScoreTone;
  value: number | null;
  label: string;
  sub: string;
  title: string;
}

const HeroBanner: React.FC<HeroBannerProps> = ({
  color,
  tone,
  value,
  label,
  sub,
  title,
}) => (
  <View className="mb-3 gap-2 rounded-xl bg-raised p-3">
    <DailyScoreSummary
      color={color}
      tone={tone}
      value={value}
      title={title}
      status={label}
      large
    />
    {sub ? (
      <Text className="text-xs leading-snug text-text-secondary">{sub}</Text>
    ) : null}
  </View>
);

interface WeeklyRecoveryDetailsProps {
  recovery: RecoveryScore;
  color: string;
}

const WeeklyRecoveryDetails: React.FC<WeeklyRecoveryDetailsProps> = ({
  recovery,
  color,
}) => {
  const { t } = useTranslation();
  const factorRows = (
    [
      [
        'hrv',
        'spo2' as IconName,
        t('dailyScores.hrv', { defaultValue: 'Heart rate variability' }),
        t('dailyScores.explain.hrv', {
          defaultValue:
            "Your last 7 nights' HRV against your usual range from the 60 nights before. At or above your usual scores 100; it falls to 0 when well below it.",
        }),
      ],
      [
        'restingHeartRate',
        'heart-rate' as IconName,
        t('dailyScores.restingHeartRate', {
          defaultValue: 'Resting heart rate',
        }),
        t('dailyScores.explain.restingHeartRate', {
          defaultValue:
            "Your last 7 nights' resting heart rate against your usual. At or below your usual scores 100; it falls to 0 when well above it.",
        }),
      ],
      [
        'sleep',
        'cycling-rest' as IconName,
        t('dailyScores.sleepContribution', {
          defaultValue: 'Sleep contribution',
        }),
        t('dailyScores.explain.sleepContribution', {
          defaultValue:
            'How much you slept over the last 7 days compared with the sleep you need. Full at your need, lower the further short you fall.',
        }),
      ],
    ] as const
  ).filter(([key]) => recovery.readiness.factors[key] !== undefined);

  return (
    <View>
      <HeroBanner
        color={color}
        tone="recovery"
        value={recovery.score}
        title={recoveryTitle(t, true)}
        label={recoverySubLabel(t, recovery)}
        sub={t('dailyScores.weeklyRecoveryContext', {
          defaultValue: 'Based on your last seven nights.',
        })}
      />
      {recovery.status === 'learning' ? (
        <Text className="text-sm text-text-secondary mb-3">
          {t('dailyScores.learningRange', {
            defaultValue:
              'Learning your usual range. A score appears after 14 nights of watch or ring data.',
          })}
        </Text>
      ) : null}
      {recovery.score === null && recovery.status === 'noData' ? (
        <Text className="text-sm text-text-secondary mb-3">
          {t('exerciseStatistics.fitness.level.noVitals', {
            defaultValue:
              'Recovery needs overnight HRV or resting heart rate from a watch or ring. Sync one to see your score.',
          })}
        </Text>
      ) : null}
      {factorRows.map(([key, icon, label, explain]) => {
        const factorScore = recovery.readiness.factors[key] ?? 0;
        return (
          <BarRow
            key={key}
            color={color}
            icon={icon}
            label={label}
            hint={t('dailyScores.weight', {
              defaultValue: '{{percent}}% weight',
              percent: Math.round(READINESS_WEIGHTS[key] * 100),
            })}
            valueText={`${formatLocalizedNumber(Math.round(factorScore))} / 100`}
            percent={factorScore}
            explain={explain}
          />
        );
      })}
      {recovery.readiness.warnings?.map((warning) => (
        <Text key={warning} className="text-sm text-text-secondary mb-2">
          {weeklyRecoveryWarning(t, warning)}
        </Text>
      ))}
      {recovery.readiness.overreachingPattern ? (
        <Text className="text-sm text-text-secondary mb-2">
          {t('exerciseStatistics.fitness.overreaching', {
            defaultValue:
              'HRV is above and resting heart rate below your usual while training is heavy. That can also be a sign of overreaching, so a high score is not an all-clear.',
          })}
        </Text>
      ) : null}
      <Text className="text-sm text-text-secondary">
        {t('dailyScores.recoveryExplain', {
          defaultValue:
            'Your recovery combines HRV, resting heart rate, and sleep. Each contribution is measured against your own recent history.',
        })}
      </Text>
    </View>
  );
};

const DailyScoresDetailScreen: React.FC<DailyScoresDetailScreenProps> = ({
  route,
}) => {
  const { t } = useTranslation();
  const today = useToday();
  const { width, fontScale } = useWindowDimensions();
  const stackTabs = width < 360 || fontScale > 1.15;
  const date = route.params?.date ?? today;
  const dateLocale = useAppLocale();
  const scrollView = useRef<ScrollViewInstance>(null);
  const historyOffset = useRef<number | null>(null);
  const historyHeading = useRef<React.ComponentRef<typeof Text>>(null);
  const { preferences } = usePreferences();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const textSecondary = useCSSVariable('--color-text-secondary') as string;
  const textMuted = useCSSVariable('--color-text-muted') as string;
  const recoveryColor = useCSSVariable(
    DAILY_SCORE_COLOR_VARS.recovery
  ) as string;
  const strainColor = useCSSVariable(DAILY_SCORE_COLOR_VARS.strain) as string;
  const sleepColor = useCSSVariable(DAILY_SCORE_COLOR_VARS.sleep) as string;
  const scoreColors: Record<DailyScoreTone, string> = {
    recovery: recoveryColor,
    strain: strainColor,
    sleep: sleepColor,
  };

  const [tab, setTab] = useState<DailyScoreTone>(
    route.params?.initialTab ?? 'recovery'
  );

  const header = useScreenHeader({
    title:
      date === today || stackTabs
        ? t('screens.dailyScores', { defaultValue: 'Daily Scores' })
        : t('screens.dailyScoresForDay', {
            day: formatDateLabel(date, t, dateLocale),
            defaultValue: 'Daily Scores · {{day}}',
          }),
    left: { kind: 'back' },
  });

  const { scores, isLoading } = useDailyScores(date);
  const [trendRange, setTrendRange] = useState<DailyScoreTrendRange>('7d');
  const [weeklyOpen, setWeeklyOpen] = useState(false);
  const numberOfDays = trendRange === '7d' ? 7 : 30;
  const morning = useMorningRecovery(date, 7, tab === 'recovery');
  const recentDay =
    morning.isFuture || morning.isUnsupported
      ? undefined
      : morning.rows?.find((row) => row.date === date);
  const expandedMorning = useMorningRecovery(
    date,
    30,
    tab === 'recovery' &&
      trendRange === '30d' &&
      !shouldShowWeeklyRecovery(
        scores?.recovery.score ?? null,
        recentDay,
        morning
      )
  );
  const expandedDay =
    morning.isFuture || morning.isUnsupported
      ? undefined
      : expandedMorning.rows?.find((row) => row.date === date);
  const currentDay =
    expandedDay &&
    (!recentDay || expandedMorning.dataUpdatedAt > morning.dataUpdatedAt)
      ? expandedDay
      : recentDay;
  const recentSnapshot =
    recentDay?.morning.state === 'fixed' ? recentDay.morning : undefined;
  const expandedSnapshot =
    expandedDay?.morning.state === 'fixed' ? expandedDay.morning : undefined;
  const fixedMorning =
    expandedSnapshot &&
    (!recentSnapshot ||
      (expandedSnapshot.fixedAt ?? '') > (recentSnapshot.fixedAt ?? ''))
      ? expandedSnapshot
      : recentSnapshot;
  const morningDay = useMemo(
    () =>
      currentDay && fixedMorning && currentDay.morning !== fixedMorning
        ? { ...currentDay, morning: fixedMorning }
        : currentDay,
    [currentDay, fixedMorning]
  );
  const useLegacyRecovery = shouldShowWeeklyRecovery(
    scores?.recovery.score ?? null,
    morningDay,
    morning
  );
  const fallbackReason = useLegacyRecovery
    ? morningFallbackReason(t, morningDay)
    : undefined;
  const useMorningTrend = tab === 'recovery' && !useLegacyRecovery;
  const morningHistory = trendRange === '7d' ? morning : expandedMorning;
  const morningRows = useMemo(
    () =>
      morningHistory.rows?.map((row) =>
        row.date === date ? (morningDay ?? row) : row
      ),
    [date, morningDay, morningHistory.rows]
  );
  const snapshot =
    morningDay?.morning.state === 'fixed'
      ? morningDay.morning.point
      : undefined;
  const recoverySource =
    morningDay?.morning.state === 'fixed'
      ? snapshot?.source
      : morningDay?.source;
  const morningScore = morningRecoveryScore(morningDay);
  const recoverySourceLabel = recoverySource
    ? t('dailyScores.recoverySourceLabel', {
        defaultValue: 'Sleep source · {{source}}',
        source: sourceDisplayName(recoverySource),
      })
    : null;
  const history = useDailyScoresRange(date, numberOfDays, !useMorningTrend);
  const trendPoints = useMemo(
    () =>
      useMorningTrend
        ? (morningRows ?? []).map((day) => {
            const score = morningRecoveryScore(day);
            return {
              day: day.date,
              score,
              annotation:
                score === null
                  ? undefined
                  : morningRecoveryHistoryLabel(t, day),
            };
          })
        : (history.days ?? []).map((day) => ({
            day: day.date,
            score: day[tab].score,
          })),
    [history.days, morningRows, t, tab, useMorningTrend]
  );
  const trendSegments: Segment<DailyScoreTrendRange>[] = [
    { key: '7d', label: t('ranges.7d', { defaultValue: '7d' }) },
    { key: '30d', label: t('ranges.30d', { defaultValue: '30d' }) },
  ];

  const segments: Segment<DailyScoreTone>[] = [
    {
      key: 'recovery',
      label: useLegacyRecovery
        ? recoveryTitle(t, true)
        : t('dailyScores.recovery', { defaultValue: 'Recovery' }),
      color: scoreColors.recovery,
    },
    {
      key: 'strain',
      label: t('dailyScores.strain', { defaultValue: 'Strain' }),
      color: scoreColors.strain,
    },
    {
      key: 'sleep',
      label: t('dailyScores.sleep', { defaultValue: 'Sleep' }),
      color: scoreColors.sleep,
    },
  ];

  const renderBody = () => {
    if (isLoading && !scores) {
      return (
        <StatusView
          loading
          title={t('common.loading', { defaultValue: 'Loading...' })}
        />
      );
    }
    if (!scores) {
      return (
        <StatusView
          icon="warning"
          iconTone="danger"
          title={t('dailyScores.loadFailed', {
            defaultValue: 'Could not load your daily scores.',
          })}
        />
      );
    }

    const { recovery, strain, sleep } = scores;
    const sourceName = sleep.source ? sourceDisplayName(sleep.source) : null;

    const partMeta = {
      duration: {
        icon: 'clock' as IconName,
        label: t('dailyScores.sleepPart.duration', {
          defaultValue: 'Time asleep',
        }),
        explain: t('dailyScores.explain.duration', {
          defaultValue:
            'Time asleep against the sleep you need. Full at your need, zero at half of it. Sleeping longer never costs points.',
        }),
      },
      regularity: {
        icon: 'calendar' as IconName,
        label: t('dailyScores.sleepPart.regularity', {
          defaultValue: 'Regular schedule',
        }),
        explain: t('dailyScores.explain.regularity', {
          defaultValue:
            'How steady the middle of your sleep is over the last week. Full within 30 minutes, zero at 90 minutes or more.',
        }),
      },
      interruptions: {
        icon: 'timer' as IconName,
        label: t('dailyScores.sleepPart.interruptions', {
          defaultValue: 'Interruptions',
        }),
        explain: t('dailyScores.explain.interruptions', {
          defaultValue:
            'Time awake after falling asleep and how often you woke. If your source does not report those, sleep efficiency is used instead.',
        }),
      },
      stages: {
        icon: 'measurements' as IconName,
        label: t('dailyScores.sleepPart.stages', {
          defaultValue: 'Deep and REM',
        }),
        explain: t('dailyScores.explain.stages', {
          defaultValue:
            'The share of deep and REM sleep. It counts for little, because wearables measure sleep stages only roughly.',
        }),
      },
    } as const;

    const sleepHeroSub =
      sleep.score === null
        ? t('dailyScores.sleepNoData', {
            defaultValue: 'No sleep recorded for this night.',
          })
        : sleep.scoreSource === 'device'
          ? t('dailyScores.sleepReportedBy', {
              defaultValue: 'Daily score reported by {{source}}',
              source:
                sourceName ??
                t('dailyScores.device', { defaultValue: 'Your device' }),
            })
          : t('dailyScores.sleepSparkyOwn', {
              defaultValue: "Sparky's own score, since your source gave none",
            });

    return (
      <ScrollView
        ref={scrollView}
        contentContainerStyle={{
          padding: 16,
          paddingBottom: 24 + activeWorkoutBarPadding,
        }}
      >
        {stackTabs && date !== today && (
          <Text className="mb-3 text-sm text-text-secondary">
            {formatDate(date, dateLocale)}
          </Text>
        )}
        <View className="mb-4">
          {stackTabs ? (
            <View className="gap-1 rounded-xl bg-raised p-1">
              {segments.map((segment) => (
                <TouchableOpacity
                  key={segment.key}
                  activeOpacity={0.7}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab === segment.key }}
                  onPress={() => setTab(segment.key)}
                  className={`min-h-11 flex-row items-center gap-2 rounded-lg border px-3 py-2 ${tab === segment.key ? 'border-border-subtle bg-surface' : 'border-transparent'}`}
                >
                  <View
                    className="size-2 rounded-full"
                    style={{ backgroundColor: segment.color }}
                  />
                  <Text className="min-w-0 flex-1 text-sm font-medium text-text-primary">
                    {segment.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            <SegmentedControl
              segments={segments}
              activeKey={tab}
              onSelect={setTab}
            />
          )}
        </View>

        <View
          testID={`daily-scores-tab-${tab}`}
          className="rounded-xl border border-border-subtle bg-surface px-3 py-3"
        >
          {tab === 'recovery' ? (
            <View>
              {!useLegacyRecovery ? (
                <>
                  <HeroBanner
                    color={scoreColors.recovery}
                    tone="recovery"
                    title={recoveryTitle(t, false)}
                    value={morningScore}
                    label={morningRecoverySubLabel(t, morningDay, morning)}
                    sub={
                      morningDay?.morning.state === 'historical' &&
                      morningDay.score !== null
                        ? morningRecoveryHistoryLabel(t, morningDay)
                        : ''
                    }
                  />
                  <View className="flex-row flex-wrap items-center justify-between gap-x-3">
                    {morningScore !== null && (
                      <Text className="text-sm text-text-secondary">
                        {t('dailyScores.morningScaleShort', {
                          defaultValue:
                            'Around 50 is normal for you. Higher means better recovery.',
                        })}
                      </Text>
                    )}
                    <TouchableOpacity
                      accessibilityRole="button"
                      onPress={() => {
                        const y = historyOffset.current;
                        if (y === null) return;
                        scrollView.current?.scrollTo({ y, animated: false });
                        requestAnimationFrame(() => {
                          const heading = historyHeading.current;
                          if (heading)
                            AccessibilityInfo.sendAccessibilityEvent(
                              heading,
                              'focus'
                            );
                        });
                      }}
                      className="min-h-11 justify-center"
                      activeOpacity={0.7}
                    >
                      <Text className="text-sm font-semibold text-text-primary underline">
                        {t('dailyScores.trend.jump', {
                          defaultValue: 'Jump to history',
                        })}
                      </Text>
                    </TouchableOpacity>
                  </View>
                  <RecoveryScoreMetrics day={morningDay} detailed />
                  <View className="gap-2 border-t border-border-subtle py-3">
                    {morningDay?.morning.state === 'provisional' && (
                      <Text className="text-xs leading-snug text-text-secondary">
                        {t('dailyScores.morningProvisionalExplain', {
                          defaultValue:
                            'This value may change while sleep data syncs.',
                        })}
                      </Text>
                    )}
                    {(morningDay?.morning.fixedAt || recoverySourceLabel) && (
                      <View className="flex-row flex-wrap gap-x-3 gap-y-1">
                        {morningDay?.morning.fixedAt && (
                          <Text className="text-xs leading-snug text-text-secondary">
                            {t('dailyScores.morningFixedAt', {
                              defaultValue: 'Fixed at {{time}}',
                              time: formatDateToTimeLabel(
                                new Date(morningDay.morning.fixedAt),
                                preferences?.time_format,
                                dateLocale
                              ),
                            })}
                          </Text>
                        )}
                        {recoverySourceLabel && (
                          <Text className="text-xs leading-snug text-text-secondary">
                            {recoverySourceLabel}
                          </Text>
                        )}
                      </View>
                    )}
                    {morningDay?.morning.state === 'fixed' &&
                      morningDay.score !== null &&
                      morningDay.score !== morningDay.morning.score && (
                        <Text className="text-xs leading-snug text-text-secondary">
                          {t('dailyScores.recoveryRecalculatedScore', {
                            defaultValue:
                              'Latest recalculation · {{score}} out of 100',
                            score: formatLocalizedNumber(
                              Math.round(morningDay.score)
                            ),
                          })}
                        </Text>
                      )}
                  </View>
                  <TouchableOpacity
                    onPress={() => setWeeklyOpen((open) => !open)}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: weeklyOpen }}
                    className="min-h-11 flex-row items-center justify-between gap-2 border-t border-border-subtle py-2"
                  >
                    <Text className="text-text-primary text-sm font-semibold">
                      {recoveryTitle(t, true)}
                    </Text>
                    <Icon
                      name={weeklyOpen ? 'chevron-down' : 'chevron-forward'}
                      color={textSecondary}
                      size={16}
                    />
                  </TouchableOpacity>
                </>
              ) : null}
              {weeklyOpen || useLegacyRecovery ? (
                <WeeklyRecoveryDetails
                  recovery={recovery}
                  color={scoreColors.recovery}
                />
              ) : null}
              {fallbackReason && (
                <View className="mt-3 border-t border-border-subtle pt-3">
                  <Text className="text-sm font-semibold text-text-primary">
                    {t('dailyScores.morningMeasurements', {
                      defaultValue: 'Morning measurements',
                    })}
                  </Text>
                  <Text className="text-sm text-text-secondary">
                    {fallbackReason}
                  </Text>
                  {recoverySourceLabel ? (
                    <Text className="text-xs text-text-secondary">
                      {recoverySourceLabel}
                    </Text>
                  ) : null}
                  <RecoveryScoreMetrics day={morningDay} detailed />
                </View>
              )}
            </View>
          ) : null}

          {tab === 'strain' ? (
            <View>
              <HeroBanner
                color={scoreColors.strain}
                tone="strain"
                title={t('dailyScores.strain', { defaultValue: 'Strain' })}
                value={strain.score}
                label={strainSubLabel(t, strain)}
                sub={t('dailyScores.heroSub', {
                  defaultValue: 'Your personal daily score · out of 100',
                })}
              />
              {strain.score === null ? (
                <Text className="text-sm text-text-secondary mb-3">
                  {t('dailyScores.strainNoData', {
                    defaultValue:
                      'No workouts or heart rate recorded for this day.',
                  })}
                </Text>
              ) : (
                <>
                  {(
                    [
                      [
                        'spo2',
                        t('dailyScores.strainCardio', {
                          defaultValue: 'Cardio workouts',
                        }),
                        strain.components.cardio,
                        t('dailyScores.explain.cardio', {
                          defaultValue:
                            'Minutes in each heart rate zone from your workouts, weighted by zone: zone 1 counts 1, zone 5 counts 5.',
                        }),
                      ],
                      [
                        'workout-settings',
                        t('dailyScores.strainLifting', {
                          defaultValue: 'Lifting',
                        }),
                        strain.components.muscular,
                        t('dailyScores.explain.lifting', {
                          defaultValue:
                            'The average effort of your working sets (RPE, or 10 minus reps in reserve) times minutes times 0.5. Sets with no effort logged count as RPE 8.',
                        }),
                      ],
                      [
                        'exercise',
                        t('dailyScores.strainOutside', {
                          defaultValue: 'Outside workouts',
                        }),
                        strain.components.allDay,
                        t('dailyScores.explain.outside', {
                          defaultValue:
                            'Heart rate in zone 2 and up, or walking, outside your workouts. Brisk walking (100 or more steps a minute) counts as zone 2 and slower walking like zone 1. Your walking days count toward your hardest day, so a big walking day is judged against your own. Heart rate beyond walking adds at most 15% of your hardest day.',
                        }),
                      ],
                    ] as [IconName, string, number, string][]
                  ).map(([icon, label, load, explain]) => (
                    <BarRow
                      key={label}
                      color={scoreColors.strain}
                      icon={icon}
                      label={label}
                      valueText={t('dailyScores.loadPoints', {
                        defaultValue: '{{value}} load points',
                        value: formatLocalizedNumber(load, {
                          maximumFractionDigits: 1,
                        }),
                      })}
                      percent={
                        strain.anchor > 0 ? (load / strain.anchor) * 100 : 0
                      }
                      explain={explain}
                    />
                  ))}
                  <Text className="text-sm text-text-secondary mb-2">
                    {strain.status === 'learning'
                      ? t('dailyScores.strainLearning', {
                          defaultValue:
                            'Still learning your hardest days, so 100 is set from a typical default for now.',
                        })
                      : t('dailyScores.strainAnchor', {
                          defaultValue:
                            '100 is about {{anchor}} load points, set from your own hardest days.',
                          anchor: formatLocalizedNumber(strain.anchor),
                        })}{' '}
                    {t('dailyScores.strainBarsHint', {
                      defaultValue:
                        'Bars show each part against that hardest day.',
                    })}
                  </Text>
                  {strain.effortAssumed ? (
                    <Text className="text-sm text-text-secondary">
                      {t('dailyScores.effortAssumed', {
                        defaultValue:
                          'Some lifting sets had no RPE or RIR, so they were counted as hard (RPE 8).',
                      })}
                    </Text>
                  ) : null}
                </>
              )}
            </View>
          ) : null}

          {tab === 'sleep' ? (
            <View>
              <HeroBanner
                color={scoreColors.sleep}
                tone="sleep"
                title={t('dailyScores.sleep', { defaultValue: 'Sleep' })}
                value={sleep.score}
                label={sleepAssessment(t, sleep.score)}
                sub={sleepHeroSub}
              />
              {sleep.score !== null ? (
                <>
                  {sleep.scoreSource === 'device' &&
                  sleep.sparkyScore != null ? (
                    <View className="mb-3">
                      <Text className="text-sm font-semibold text-text-primary">
                        {t('dailyScores.sparkyScoredIt', {
                          defaultValue:
                            'How Sparky scored the night: {{score}}',
                          score: formatLocalizedNumber(
                            Math.round(sleep.sparkyScore)
                          ),
                        })}
                      </Text>
                      <Text className="text-sm text-text-secondary mt-1">
                        {t('dailyScores.sleepDifferent', {
                          defaultValue:
                            'Your device works out its own score its own way, so the two can differ. The parts below explain the Sparky score.',
                        })}
                      </Text>
                    </View>
                  ) : null}
                  {sleep.parts.map((part) => {
                    const meta = partMeta[part.key];
                    return (
                      <BarRow
                        key={part.key}
                        color={scoreColors.sleep}
                        icon={meta.icon}
                        label={meta.label}
                        hint={t('dailyScores.weight', {
                          defaultValue: '{{percent}}% weight',
                          percent: part.weight,
                        })}
                        valueText={
                          part.score === null
                            ? t('dailyScores.notRecorded', {
                                defaultValue: 'not recorded',
                              })
                            : `${formatLocalizedNumber(part.score)} / 100`
                        }
                        percent={part.score ?? 0}
                        explain={meta.explain}
                      />
                    );
                  })}
                  {sleep.needHours !== null ? (
                    <Text className="text-sm text-text-secondary">
                      {t('dailyScores.sleepNeed', {
                        defaultValue: 'Scored against a need of {{hours}} h.',
                        hours: formatLocalizedNumber(sleep.needHours),
                      })}
                    </Text>
                  ) : null}
                </>
              ) : null}
            </View>
          ) : null}
        </View>
        <View
          testID="daily-scores-trend"
          onLayout={({ nativeEvent }) => {
            historyOffset.current = nativeEvent.layout.y;
          }}
          className="mt-3 rounded-xl border border-border-subtle bg-surface p-3"
        >
          <View className="mb-2 flex-row flex-wrap items-center justify-between gap-3">
            <Text
              ref={historyHeading}
              accessible
              accessibilityRole="header"
              className="text-text-primary text-base font-semibold flex-1"
            >
              {t('dailyScores.trend.title', { defaultValue: 'History' })}
            </Text>
            <View className={stackTabs ? 'w-full' : 'min-w-36'}>
              <SegmentedControl
                segments={trendSegments}
                activeKey={trendRange}
                onSelect={setTrendRange}
                comfortable
              />
            </View>
          </View>
          {useMorningTrend ? (
            <RecoveryVitalHistory
              date={date}
              strainColor={scoreColors.strain}
              rows={morningRows}
              points={trendPoints}
              color={scoreColors[tab]}
              range={trendRange}
              isLoading={morningHistory.isLoading}
              isError={morningHistory.isError}
            />
          ) : (
            <DailyScoreTrendChart
              points={trendPoints}
              color={scoreColors[tab]}
              range={trendRange}
              isLoading={history.isLoading}
              isError={history.isError}
            />
          )}
        </View>
        <View className="px-2">
          <TouchableOpacity
            onPress={() => void Linking.openURL(DOCS_URL)}
            activeOpacity={0.7}
            accessibilityRole="link"
            className="flex-row items-center gap-1.5 mt-4 pt-3 border-t border-border-subtle"
          >
            <Icon name="link" size={14} color={textSecondary} />
            <Text className="text-xs text-text-secondary underline">
              {t('dailyScores.howWorkedOut', {
                defaultValue:
                  'How these scores are worked out, with every formula',
              })}
            </Text>
          </TouchableOpacity>

          <View className="flex-row items-start gap-2 mt-3">
            <Icon
              name="info-circle"
              size={15}
              color={textMuted}
              style={{ marginTop: 1 }}
            />
            <Text className="text-xs text-text-muted flex-1 leading-4">
              {t('dailyScores.illness', {
                defaultValue:
                  'A normal score does not rule out illness, and a low one does not diagnose it. If how you feel disagrees, go by how you feel.',
              })}
            </Text>
          </View>
        </View>
      </ScrollView>
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      {renderBody()}
    </View>
  );
};

export default DailyScoresDetailScreen;
