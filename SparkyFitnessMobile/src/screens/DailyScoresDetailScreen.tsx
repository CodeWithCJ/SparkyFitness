import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Linking,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useCSSVariable } from 'uniwind';
import { READINESS_WEIGHTS, sourceDisplayName } from '@workspace/shared';

import Icon, { type IconName } from '../components/Icon';
import SegmentedControl, { type Segment } from '../components/SegmentedControl';
import StatusView from '../components/StatusView';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useDailyScores } from '../hooks/useDailyScores';
import { useDailyScoresRange } from '../hooks/useDailyScoresRange';
import DailyScoreTrendChart, {
  type DailyScoreTrendRange,
} from '../components/DailyScoreTrendChart';
import { useToday } from '../hooks/useDeviceClock';
import { formatDateLabel } from '../utils/dateUtils';
import { formatLocalizedNumber } from '../localization';
import {
  DAILY_SCORE_COLOR_VARS,
  recoveryHeroLabel,
  strainSubLabel,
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
  return (
    <View className="mb-4">
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-row items-center flex-1 flex-wrap gap-1.5">
          <Icon name={icon} size={16} color={color} />
          <Text className="text-text-primary text-sm font-semibold">
            {label}
          </Text>
          {hint ? (
            <Text className="text-text-muted text-xs">{hint}</Text>
          ) : null}
        </View>
        <Text className="text-text-primary text-sm font-semibold">
          {valueText}
        </Text>
      </View>
      <View className="mt-1.5 h-2 overflow-hidden rounded-full bg-progress-track">
        <View
          className="h-full rounded-full"
          style={{ width: `${clamped}%`, backgroundColor: color }}
        />
      </View>
      <Text className="mt-1.5 text-xs text-text-secondary leading-4">
        {explain}
      </Text>
    </View>
  );
};

interface HeroBannerProps {
  color: string;
  value: number | null;
  label: string;
  sub: string;
}

const HeroBanner: React.FC<HeroBannerProps> = ({
  color,
  value,
  label,
  sub,
}) => (
  <View
    className="flex-row items-center rounded-xl p-4 mb-4 bg-raised"
    style={{ borderLeftWidth: 4, borderLeftColor: color }}
  >
    <Text className="text-4xl font-bold mr-4" style={{ color }}>
      {value === null ? '–' : formatLocalizedNumber(Math.round(value))}
    </Text>
    <View className="flex-1">
      <Text className="text-text-primary text-base font-semibold">{label}</Text>
      <Text className="text-text-secondary text-xs mt-0.5">{sub}</Text>
    </View>
  </View>
);

const DailyScoresDetailScreen: React.FC<DailyScoresDetailScreenProps> = ({
  route,
}) => {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const date = route.params?.date ?? today;
  const dateLocale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';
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
      date === today
        ? t('screens.dailyScores', { defaultValue: 'Daily Scores' })
        : t('screens.dailyScoresForDay', {
            day: formatDateLabel(date, t, dateLocale),
            defaultValue: 'Daily Scores · {{day}}',
          }),
    left: { kind: 'back' },
  });

  const { scores, isLoading, isError } = useDailyScores(date);
  const [trendRange, setTrendRange] = useState<DailyScoreTrendRange>('7d');
  const history = useDailyScoresRange(date, trendRange === '7d' ? 7 : 30);
  const trendPoints = useMemo(
    () =>
      (history.days ?? []).map((day) => ({
        day: day.date,
        score: day[tab].score,
      })),
    [history.days, tab]
  );
  const trendSegments: Segment<DailyScoreTrendRange>[] = [
    { key: '7d', label: t('ranges.7d', { defaultValue: '7d' }) },
    { key: '30d', label: t('ranges.30d', { defaultValue: '30d' }) },
  ];

  const segments: Segment<DailyScoreTone>[] = [
    {
      key: 'recovery',
      label: t('dailyScores.recovery', { defaultValue: 'Recovery' }),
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
    if (isError || !scores) {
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

    const sleepHeroLabel =
      sleep.score === null
        ? t('dailyScores.noData', { defaultValue: 'No data' })
        : sleep.score >= 85
          ? t('dailyScores.sleepWords.great', { defaultValue: 'Restorative' })
          : sleep.score >= 70
            ? t('dailyScores.sleepWords.good', { defaultValue: 'Solid night' })
            : t('dailyScores.sleepWords.short', {
                defaultValue: 'Lighter night',
              });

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
        contentContainerStyle={{
          padding: 16,
          paddingBottom: 24 + activeWorkoutBarPadding,
        }}
      >
        <View className="mb-4">
          <View className="flex-row items-center gap-1.5 mb-1">
            <Icon name="spo2" size={12} color={textMuted} />
            <Text className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              {t('dailyScores.eyebrow', {
                defaultValue: 'Behind your numbers',
              })}
            </Text>
          </View>
          <Text className="text-2xl font-bold text-text-primary">
            {t('dailyScores.dialogTitle', {
              defaultValue: 'What moved your scores',
            })}
          </Text>
          <Text className="text-sm text-text-secondary mt-1">
            {t('dailyScores.dialogHint', {
              defaultValue:
                "A closer look at today's contributors. Every score is relative to your own recent history.",
            })}
          </Text>
        </View>

        <View className="mb-4">
          <SegmentedControl
            segments={segments}
            activeKey={tab}
            onSelect={setTab}
          />
        </View>

        <View
          testID="daily-scores-trend"
          className="bg-surface rounded-xl p-4 mb-4 shadow-sm"
        >
          <View className="flex-row items-center justify-between mb-2 gap-3">
            <Text className="text-text-primary text-base font-semibold flex-1">
              {t('dailyScores.trend.title', { defaultValue: 'History' })}
            </Text>
            <View className="w-28">
              <SegmentedControl
                segments={trendSegments}
                activeKey={trendRange}
                onSelect={setTrendRange}
              />
            </View>
          </View>
          <DailyScoreTrendChart
            points={trendPoints}
            color={scoreColors[tab]}
            range={trendRange}
            isLoading={history.isLoading}
            isError={history.isError}
          />
        </View>

        <View
          testID={`daily-scores-tab-${tab}`}
          className="bg-surface rounded-xl p-4 shadow-sm"
        >
          {tab === 'recovery' ? (
            <View>
              <HeroBanner
                color={scoreColors.recovery}
                value={recovery.score}
                label={recoveryHeroLabel(t, recovery)}
                sub={t('dailyScores.heroSub', {
                  defaultValue: 'Your personal daily score · out of 100',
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
                    color={scoreColors.recovery}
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
              {recovery.readiness.warnings?.includes('respiration') ? (
                <Text className="text-sm text-text-secondary mb-2">
                  {t('exerciseStatistics.fitness.warning.respiration', {
                    defaultValue:
                      "Your breathing rate last night was well above your usual. This caps today's score; it is not a diagnosis.",
                  })}
                </Text>
              ) : null}
              {recovery.readiness.warnings?.includes('skinTemperature') ? (
                <Text className="text-sm text-text-secondary mb-2">
                  {t('exerciseStatistics.fitness.warning.skinTemperature', {
                    defaultValue:
                      "Your skin temperature has been well above your usual two nights running. This caps today's score; it is not a diagnosis.",
                  })}
                </Text>
              ) : null}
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
          ) : null}

          {tab === 'strain' ? (
            <View>
              <HeroBanner
                color={scoreColors.strain}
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
                      'No workouts or heart rate recorded for today.',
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
                      valueText={formatLocalizedNumber(load)}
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
                value={sleep.score}
                label={sleepHeroLabel}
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
