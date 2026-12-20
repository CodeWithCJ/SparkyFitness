import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import type {
  FormStatus,
  ReadinessFactor,
  ReadinessLevel,
  FitnessFatigueResponse,
} from '@workspace/shared';
import StatusView from '../StatusView';
import { formatLocalizedNumber } from '../../localization';

interface FitnessFatigueCardProps {
  data: FitnessFatigueResponse | undefined;
  isLoading: boolean;
  isError: boolean;
}

const BAR_AREA_HEIGHT = 64;
/** Days of form shown as bars. */
const FORM_DAYS = 28;

const LEVEL_COLOR: Record<ReadinessLevel, string> = {
  noData: 'text-text-secondary',
  low: 'text-text-danger-subtle',
  moderate: 'text-text-warning',
  high: 'text-text-success',
};

/**
 * Today's readiness (recovery) and the fitness / fatigue / form numbers, with
 * the last four weeks of form. Readiness comes from the last seven nights of
 * HRV and resting heart rate against the person's usual, and recent sleep;
 * form is shown for context and not scored. A guide, not a measurement.
 */
const FitnessFatigueCard: React.FC<FitnessFatigueCardProps> = ({
  data,
  isLoading,
  isError,
}) => {
  const { t } = useTranslation();

  const levelText = (level: ReadinessLevel): string => {
    switch (level) {
      case 'high':
        return t('exerciseStatistics.fitness.level.high', {
          defaultValue: 'Ready for a hard session.',
        });
      case 'moderate':
        return t('exerciseStatistics.fitness.level.moderate', {
          defaultValue: 'Fine for a normal session, but not your hardest.',
        });
      case 'low':
        return t('exerciseStatistics.fitness.level.low', {
          defaultValue:
            'Not recovered. An easy day or rest is the better call.',
        });
      default:
        return t('exerciseStatistics.fitness.level.noVitals', {
          defaultValue:
            'Recovery needs overnight HRV or resting heart rate from a watch or ring. Sync one to see your score.',
        });
    }
  };

  const statusText = (status: FormStatus): string | null => {
    switch (status) {
      case 'fresh':
        return t('exerciseStatistics.fitness.form.fresh', {
          defaultValue:
            'Fresh: recent training is light against what you have built.',
        });
      case 'tired':
        return t('exerciseStatistics.fitness.form.tired', {
          defaultValue:
            'Tired: recent training is heavy against what you have built.',
        });
      case 'neutral':
        return t('exerciseStatistics.fitness.form.neutral', {
          defaultValue:
            'Balanced: recent training matches what you have built.',
        });
      case 'learning':
        return t('exerciseStatistics.fitness.form.learning', {
          defaultValue: 'Still learning your normal. Keep logging.',
        });
      default:
        return null;
    }
  };

  const factorLabel = (factor: ReadinessFactor): string => {
    switch (factor) {
      case 'form':
        return t('exerciseStatistics.fitness.factor.form', {
          defaultValue: 'Training form',
        });
      case 'sleep':
        return t('exerciseStatistics.fitness.factor.sleep', {
          defaultValue: 'Sleep',
        });
      case 'restingHeartRate':
        return t('exerciseStatistics.fitness.factor.restingHeartRate', {
          defaultValue: 'Resting heart rate',
        });
      default:
        return t('exerciseStatistics.fitness.factor.hrv', {
          defaultValue: 'HRV',
        });
    }
  };

  /**
   * "41 ms over the last 6 nights; your usual is 65 to 72 ms (from 40 nights)
   * · last night 38 ms" under a watch factor.
   */
  const vitalText = (
    factor: ReadinessFactor,
    readiness: FitnessFatigueResponse['readiness']
  ): string | null => {
    if (factor !== 'hrv' && factor !== 'restingHeartRate') return null;
    const vital = readiness.vitals?.[factor];
    if (!vital) return null;
    const format = (value: number) =>
      formatLocalizedNumber(value, { maximumFractionDigits: 1 });
    const unit = factor === 'hrv' ? 'ms' : 'bpm';
    const values = {
      current: format(vital.current),
      baseline: format(vital.baseline),
      low: vital.usualLow === undefined ? '' : format(vital.usualLow),
      high: vital.usualHigh === undefined ? '' : format(vital.usualHigh),
      recent: vital.recentNights ?? 0,
      count: vital.nights ?? 0,
      unit,
    };
    const main =
      vital.usualLow !== undefined && vital.usualHigh !== undefined
        ? t('exerciseStatistics.fitness.vital.weekRange', {
            ...values,
            defaultValue:
              '{{current}} {{unit}} over the last {{recent}} nights; your usual is {{low}} to {{high}} {{unit}} (from {{count}} nights)',
          })
        : t('exerciseStatistics.fitness.vital.weekLearning', {
            ...values,
            defaultValue:
              '{{current}} {{unit}} over the last {{recent}} nights; your usual so far is {{baseline}} {{unit}} (from {{count}} nights)',
          });
    if (vital.lastNight === undefined) return main;
    const lastNight = t('exerciseStatistics.fitness.vital.lastNight', {
      value: format(vital.lastNight),
      unit,
      defaultValue: 'last night {{value}} {{unit}}',
    });
    return `${main} · ${lastNight}`;
  };

  const renderBody = () => {
    if (isLoading) return <StatusView inline loading />;
    if (!data) {
      return isError ? (
        <Text className="text-text-secondary text-sm">
          {t('exerciseStatistics.fitness.loadFailed', {
            defaultValue: 'Could not load your readiness.',
          })}
        </Text>
      ) : null;
    }
    const { readiness, fitnessFatigue } = data;
    const today = fitnessFatigue.today;
    // Scored factors (a newer server never sends form), then any watch
    // measure still learning its usual range.
    const factors: [ReadinessFactor, number | null][] = [
      ...(Object.entries(readiness.factors) as [ReadinessFactor, number][]),
      ...(readiness.learning ?? []).map(
        (factor) => [factor, null] as [ReadinessFactor, null]
      ),
    ];
    const learning = (readiness.learning ?? []).length > 0;
    const recent = fitnessFatigue.points.slice(-FORM_DAYS);
    const peak = Math.max(1, ...recent.map((point) => Math.abs(point.form)));
    const half = BAR_AREA_HEIGHT / 2;
    const formText = statusText(fitnessFatigue.status);
    return (
      <>
        <View className="flex-row items-end mb-1">
          <Text className="text-text-primary text-3xl font-bold">
            {readiness.score === null
              ? '–'
              : formatLocalizedNumber(readiness.score)}
          </Text>
          <Text className="text-text-secondary text-sm ml-1 mb-1">
            {t('exerciseStatistics.fitness.outOf', {
              defaultValue: 'readiness out of 100',
            })}
          </Text>
        </View>
        <Text className={`text-sm mb-3 ${LEVEL_COLOR[readiness.level]}`}>
          {readiness.level === 'noData' && learning
            ? t('exerciseStatistics.fitness.level.learningUsual', {
                defaultValue:
                  'Learning your usual range. Keep wearing your watch or ring at night: a score appears after 14 nights, with at least 3 of the last 7.',
              })
            : levelText(readiness.level)}
        </Text>
        {(readiness.warnings ?? []).map((warning) => (
          <Text key={warning} className="text-text-warning text-sm mb-2">
            {warning === 'respiration'
              ? t('exerciseStatistics.fitness.warning.respiration', {
                  defaultValue:
                    "Your breathing rate last night was well above your usual. This caps today's score; it is not a diagnosis.",
                })
              : t('exerciseStatistics.fitness.warning.skinTemperature', {
                  defaultValue:
                    "Your skin temperature has been well above your usual two nights running. This caps today's score; it is not a diagnosis.",
                })}
          </Text>
        ))}
        {readiness.overreachingPattern ? (
          <Text className="text-text-warning text-sm mb-2">
            {t('exerciseStatistics.fitness.overreaching', {
              defaultValue:
                'HRV is above and resting heart rate below your usual while training is heavy. That can also be a sign of overreaching, so a high score is not an all-clear.',
            })}
          </Text>
        ) : null}
        {factors.map(([factor, score]) => {
          const detail = vitalText(factor, readiness);
          return (
            <View key={factor} className="mb-1">
              <View className="flex-row justify-between">
                <Text
                  className={`text-sm ${
                    factor === readiness.weakest
                      ? 'text-text-primary font-semibold'
                      : 'text-text-secondary'
                  }`}
                >
                  {factorLabel(factor)}
                </Text>
                <Text className="text-text-secondary text-sm">
                  {score === null
                    ? t('exerciseStatistics.fitness.learningShort', {
                        defaultValue: 'Learning',
                      })
                    : formatLocalizedNumber(score)}
                </Text>
              </View>
              {detail ? (
                <Text className="text-text-muted text-xs">{detail}</Text>
              ) : null}
            </View>
          );
        })}
        <Text className="text-text-muted text-xs mt-2">
          {t('exerciseStatistics.fitness.disclaimer', {
            defaultValue:
              'A guide from your own data, not a medical measurement. If how you feel disagrees, go by how you feel.',
          })}
        </Text>
        {today ? (
          <>
            <View className="flex-row justify-between mt-3 mb-2">
              {(
                [
                  ['fitness', today.fitness],
                  ['fatigue', today.fatigue],
                  ['form', today.form],
                ] as const
              ).map(([key, value]) => (
                <View key={key} className="items-center flex-1">
                  <Text className="text-text-primary text-lg font-bold">
                    {formatLocalizedNumber(Math.round(value))}
                  </Text>
                  <Text className="text-text-muted text-xs">
                    {key === 'fitness'
                      ? t('exerciseStatistics.fitness.fitness', {
                          defaultValue: 'Fitness',
                        })
                      : key === 'fatigue'
                        ? t('exerciseStatistics.fitness.fatigue', {
                            defaultValue: 'Fatigue',
                          })
                        : t('exerciseStatistics.fitness.formLabel', {
                            defaultValue: 'Form',
                          })}
                  </Text>
                </View>
              ))}
            </View>
            <View
              className="flex-row items-center"
              style={{ height: BAR_AREA_HEIGHT, gap: 2 }}
            >
              {recent.map((point) => {
                const size = Math.max(
                  2,
                  Math.round((Math.abs(point.form) / peak) * half)
                );
                return (
                  <View
                    key={point.day}
                    testID="form-bar"
                    className="flex-1 justify-center"
                    style={{ height: BAR_AREA_HEIGHT }}
                  >
                    <View
                      className={
                        point.form >= 0 ? 'bg-progress-track' : 'bg-exercise'
                      }
                      style={{
                        height: size,
                        marginTop: point.form >= 0 ? half - size : half,
                        marginBottom: 0,
                        position: 'absolute',
                        left: 0,
                        right: 0,
                      }}
                    />
                  </View>
                );
              })}
            </View>
            {formText ? (
              <Text className="text-text-secondary text-xs mt-2">
                {formText}
              </Text>
            ) : null}
          </>
        ) : null}
      </>
    );
  };

  return (
    <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
      <Text className="text-text-primary text-base font-bold">
        {t('exerciseStatistics.fitness.title', {
          defaultValue: 'Readiness and Form',
        })}
      </Text>
      <Text className="text-text-secondary text-xs mt-0.5 mb-3">
        {t('exerciseStatistics.fitness.subtitleRecovery', {
          defaultValue:
            'How recovered you look today: overnight HRV and resting heart rate over the last 7 nights against your usual, and recent sleep. Training form is shown below but not scored.',
        })}
      </Text>
      {renderBody()}
    </View>
  );
};

export default FitnessFatigueCard;
