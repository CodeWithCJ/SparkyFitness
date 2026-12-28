import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import type { TrainingStatus, TrainingStatusResult } from '@workspace/shared';
import { formatLocalizedNumber } from '../../localization';

interface TrainingStatusCardProps {
  result: TrainingStatusResult | null;
  /** The VO2 max readings are the run-based estimate, not a device's. */
  vo2MaxIsEstimate?: boolean;
}

/**
 * A one-word read of where training is heading, from the fitness curve over
 * four weeks, this week against it, and the VO2 max trend. Every status is
 * worded as what the numbers did, with a cause a person can recognise; none
 * is a warning. Nothing is drawn without training history.
 */
const TrainingStatusCard: React.FC<TrainingStatusCardProps> = ({
  result,
  vo2MaxIsEstimate = false,
}) => {
  const { t } = useTranslation();
  if (!result || result.status === 'noData') return null;

  const copy: Record<
    Exclude<TrainingStatus, 'noData'>,
    { label: string; text: string }
  > = {
    learning: {
      label: t('trainingStatus.learning', { defaultValue: 'Learning' }),
      text: t('trainingStatus.learningText', {
        defaultValue:
          'Keep logging workouts. A status appears once there are a few weeks of training to compare.',
      }),
    },
    productive: {
      label: t('trainingStatus.productive', { defaultValue: 'Productive' }),
      text: t('trainingStatus.productiveText', {
        defaultValue:
          'Fitness is holding or rising and VO2 max is going up. Your training is paying off.',
      }),
    },
    building: {
      label: t('trainingStatus.building', { defaultValue: 'Building' }),
      text: t('trainingStatus.buildingText', {
        defaultValue: 'Your fitness is rising as your training builds.',
      }),
    },
    maintaining: {
      label: t('trainingStatus.maintaining', { defaultValue: 'Maintaining' }),
      text: t('trainingStatus.maintainingText', {
        defaultValue:
          'Your training is keeping your fitness about where it was a month ago.',
      }),
    },
    recovery: {
      label: t('trainingStatus.recovery', { defaultValue: 'Recovery' }),
      text: t('trainingStatus.recoveryText', {
        defaultValue:
          'A lighter stretch: fitness is holding while recent fatigue comes down.',
      }),
    },
    highLoad: {
      label: t('trainingStatus.highLoad', { defaultValue: 'High load' }),
      text: t('trainingStatus.highLoadText', {
        defaultValue:
          'This week is well above your usual. That suits a planned hard block, and an easier day or two lets it settle.',
      }),
    },
    unproductive: {
      label: t('trainingStatus.unproductive', {
        defaultValue: 'Unproductive',
      }),
      text: t('trainingStatus.unproductiveText', {
        defaultValue:
          'Training is steady but VO2 max has dipped. Sleep, stress, heat or a cold can do this, and it usually passes.',
      }),
    },
    detraining: {
      label: t('trainingStatus.detraining', { defaultValue: 'Detraining' }),
      text: t('trainingStatus.detrainingText', {
        defaultValue:
          'Fitness has eased down over four weeks of lighter training. That is normal after a break, and regular sessions bring it back.',
      }),
    },
  };
  const { label, text } = copy[result.status];

  const signed = (value: number, digits: number) =>
    `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatLocalizedNumber(
      Math.abs(value),
      { minimumFractionDigits: digits, maximumFractionDigits: digits }
    )}`;
  const facts: string[] = [];
  if (result.status !== 'learning' && result.fitnessChangePercent != null) {
    facts.push(
      t('trainingStatus.fitnessChange', {
        defaultValue: 'Fitness {{value}}% in 4 weeks',
        value: signed(result.fitnessChangePercent, 0),
      })
    );
  }
  if (result.status !== 'learning' && result.vo2MaxChange != null) {
    facts.push(
      vo2MaxIsEstimate
        ? t('trainingStatus.vo2MaxChangeEstimate', {
            defaultValue: 'Estimated VO2 max {{value}} in 4 weeks',
            value: signed(result.vo2MaxChange, 1),
          })
        : t('trainingStatus.vo2MaxChange', {
            defaultValue: 'VO2 max {{value}} in 4 weeks',
            value: signed(result.vo2MaxChange, 1),
          })
    );
  }

  return (
    <View
      className="bg-surface rounded-xl p-4 mb-4 shadow-sm"
      testID="training-status-card"
    >
      <Text className="text-text-primary text-base font-bold">
        {t('trainingStatus.title', { defaultValue: 'Training Status' })}
      </Text>
      <Text
        className="text-text-primary text-2xl font-bold mt-2"
        testID="training-status-label"
      >
        {label}
      </Text>
      <Text className="text-text-secondary text-sm mt-1">{text}</Text>
      {facts.length > 0 ? (
        <View className="flex-row flex-wrap mt-2">
          {facts.map((fact) => (
            <Text key={fact} className="text-text-muted text-xs mr-4">
              {fact}
            </Text>
          ))}
        </View>
      ) : null}
      <Text className="text-text-muted text-xs mt-2">
        {t('trainingStatus.disclaimer', {
          defaultValue:
            'Read from your own training load and VO2 max over the last four weeks. A guide, not a judgement.',
        })}
      </Text>
    </View>
  );
};

export default TrainingStatusCard;
