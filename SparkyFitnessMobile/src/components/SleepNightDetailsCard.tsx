import {
  DEVICE_SLEEP_SCORE_PARTS,
  convertTemperatureDelta,
  type DeviceSleepScorePart,
  type DeviceSleepScorePartKey,
  type SleepDeviceDetails,
  type TemperatureUnit,
} from '@workspace/shared';
import type { TFunction } from 'i18next';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { formatLocalizedNumber } from '../localization';
import { formatSleepDuration } from '../utils/sleepDay';
import {
  isSilentCode,
  needAdjustmentDirection,
  sleepInsightKind,
  wordDeviceCode,
} from '../utils/sleepNight';

const PERCENT_PARTS: readonly DeviceSleepScorePartKey[] = [
  'deepPercentage',
  'lightPercentage',
  'remPercentage',
];

const whole = (value: number) =>
  formatLocalizedNumber(value, { maximumFractionDigits: 0 });

const partLabel = (part: DeviceSleepScorePartKey, t: TFunction): string => {
  switch (part) {
    case 'overall':
      return t('sleep.night.partOverall', { defaultValue: 'Overall' });
    case 'totalDuration':
      return t('sleep.night.partDuration', { defaultValue: 'Duration' });
    case 'stress':
      return t('sleep.night.partStress', { defaultValue: 'Stress' });
    case 'awakeCount':
      return t('sleep.night.partAwakeCount', { defaultValue: 'Times awake' });
    case 'restlessness':
      return t('sleep.night.partRestlessness', {
        defaultValue: 'Restlessness',
      });
    case 'deepPercentage':
      return t('sleep.night.partDeep', { defaultValue: 'Deep sleep' });
    case 'lightPercentage':
      return t('sleep.night.partLight', { defaultValue: 'Light sleep' });
    case 'remPercentage':
      return t('sleep.night.partRem', { defaultValue: 'REM sleep' });
  }
};

/** A device's rating, worded; an unknown one as the device sent it. */
const ratingLabel = (qualifier: string | undefined, t: TFunction) => {
  switch (qualifier?.toUpperCase()) {
    case 'EXCELLENT':
      return t('sleep.night.ratingExcellent', { defaultValue: 'Excellent' });
    case 'GOOD':
      return t('sleep.night.ratingGood', { defaultValue: 'Good' });
    case 'FAIR':
      return t('sleep.night.ratingFair', { defaultValue: 'Fair' });
    case 'POOR':
      return t('sleep.night.ratingPoor', { defaultValue: 'Poor' });
    default:
      return wordDeviceCode(qualifier);
  }
};

/** Garmin's one-line verdict on the night; unknown codes worded as sent. */
const feedbackLabel = (code: string | undefined, t: TFunction) => {
  if (isSilentCode(code)) return null;
  switch (code?.toUpperCase()) {
    case 'POSITIVE_OPTIMAL_STRUCTURE':
      return t('sleep.night.feedbackOptimalStructure', {
        defaultValue: 'Well-balanced sleep stages',
      });
    case 'POSITIVE_HIGHLY_RECOVERING':
      return t('sleep.night.feedbackHighlyRecovering', {
        defaultValue: 'Highly restorative sleep',
      });
    case 'POSITIVE_LONG_AND_DEEP':
      return t('sleep.night.feedbackLongAndDeep', {
        defaultValue: 'Long and deep sleep',
      });
    default:
      return wordDeviceCode(code);
  }
};

const insightLabel = (details: SleepDeviceDetails, t: TFunction) => {
  switch (
    sleepInsightKind(details.score_insight, details.score_personalized_insight)
  ) {
    case 'exerciseVigorous':
      return t('sleep.night.insightExerciseVigorous', {
        defaultValue: 'Slept well after vigorous exercise during the day.',
      });
    case 'exerciseModerate':
      return t('sleep.night.insightExerciseModerate', {
        defaultValue: 'Slept well after moderate exercise during the day.',
      });
    case 'exercise':
      return t('sleep.night.insightExercise', {
        defaultValue: 'Slept well after exercise during the day.',
      });
    case 'veryStressfulDay':
      return t('sleep.night.insightVeryStressfulDay', {
        defaultValue: 'Slept well despite a very stressful day.',
      });
    case 'stressfulDay':
      return t('sleep.night.insightStressfulDay', {
        defaultValue: 'Slept well despite a stressful day.',
      });
    default:
      return null;
  }
};

/** What the part measured against Garmin's target, when it sent both. */
const partDetail = (
  key: DeviceSleepScorePartKey,
  part: DeviceSleepScorePart,
  timeAsleepSeconds: number | null | undefined,
  t: TFunction
): string | null => {
  const { optimal_start: low, optimal_end: high } = part;
  if (PERCENT_PARTS.includes(key) && part.value != null) {
    return low != null && high != null
      ? t('sleep.night.percentOfNightTarget', {
          defaultValue: '{{value}}% of the night · target {{low}}–{{high}}%',
          value: whole(part.value),
          low: whole(low),
          high: whole(high),
        })
      : t('sleep.night.percentOfNight', {
          defaultValue: '{{value}}% of the night',
          value: whole(part.value),
        });
  }
  if (key === 'totalDuration' && high != null && high > 0) {
    const target = formatSleepDuration(high, t);
    return timeAsleepSeconds != null
      ? t('sleep.night.durationTarget', {
          defaultValue: '{{asleep}} asleep · target {{target}}',
          asleep: formatSleepDuration(timeAsleepSeconds, t),
          target,
        })
      : t('sleep.night.targetOnly', {
          defaultValue: 'Target {{target}}',
          target,
        });
  }
  return null;
};

const Row: React.FC<{
  label: string;
  value: string;
  detail?: string | null;
  testID?: string;
}> = ({ label, value, detail, testID }) => (
  <View testID={testID} className="py-1.5">
    <View className="flex-row flex-wrap justify-between gap-x-2 gap-y-0.5">
      <Text className="text-sm text-text-secondary max-w-full">{label}</Text>
      <Text className="text-sm font-medium text-text-primary text-right max-w-full">
        {value}
      </Text>
    </View>
    {detail ? (
      <Text className="text-xs text-text-muted mt-0.5">{detail}</Text>
    ) : null}
  </View>
);

const SubHeading: React.FC<{ children: string }> = ({ children }) => (
  <Text className="text-xs font-semibold uppercase text-text-muted mt-3 mb-1">
    {children}
  </Text>
);

const numberOf = (value: number | string | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const codeOf = (value: number | string | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** What raised or lowered tonight's sleep need, worded; null when nothing did. */
const needReasons = (
  need: Record<string, number | string>,
  t: TFunction
): string | null => {
  const factors: [string, string][] = [
    [
      'trainingFeedback',
      t('sleep.night.factorTraining', { defaultValue: 'training' }),
    ],
    [
      'sleepHistoryAdjustment',
      t('sleep.night.factorRecentSleep', { defaultValue: 'recent sleep' }),
    ],
    ['hrvAdjustment', t('sleep.night.factorHrv', { defaultValue: 'HRV' })],
    ['napAdjustment', t('sleep.night.factorNaps', { defaultValue: 'naps' })],
  ];
  const up: string[] = [];
  const down: string[] = [];
  for (const [key, label] of factors) {
    const direction = needAdjustmentDirection(codeOf(need[key]));
    if (direction === 'up') up.push(label);
    if (direction === 'down') down.push(label);
  }
  const parts: string[] = [];
  if (up.length > 0) {
    parts.push(
      t('sleep.night.needRaisedBy', {
        defaultValue: 'Raised by {{factors}}',
        factors: up.join(', '),
      })
    );
  }
  if (down.length > 0) {
    parts.push(
      t('sleep.night.needLoweredBy', {
        defaultValue: 'Lowered by {{factors}}',
        factors: down.join(', '),
      })
    );
  }
  return parts.length > 0 ? parts.join(' · ') : null;
};

interface Props {
  details: SleepDeviceDetails;
  timeAsleepSeconds: number | null | undefined;
  showSkinTemperature: boolean;
  temperatureUnit: TemperatureUnit;
  trainingLoad: number | null | undefined;
}

/**
 * Garmin's verdict on the night and how it rated each part, tonight's sleep
 * need and what moved it, and the night's other readings. Garmin's codes are
 * worded here; one we cannot word well is left out rather than shown raw.
 */
const SleepNightDetailsCard: React.FC<Props> = ({
  details,
  timeAsleepSeconds,
  showSkinTemperature,
  temperatureUnit,
  trainingLoad,
}) => {
  const { t } = useTranslation();

  const feedback = feedbackLabel(details.score_feedback, t);
  const insight = insightLabel(details, t);

  const partRows: React.ReactNode[] = [];
  for (const key of DEVICE_SLEEP_SCORE_PARTS) {
    if (key === 'overall') continue;
    const part = details.score_breakdown?.[key];
    const rating = part ? ratingLabel(part.qualifier, t) : null;
    if (!part || !rating) continue;
    partRows.push(
      <Row
        key={key}
        testID={`sleep-night-part-${key}`}
        label={partLabel(key, t)}
        value={rating}
        detail={partDetail(key, part, timeAsleepSeconds, t)}
      />
    );
  }

  const need = details.sleep_need ?? {};
  const needActual = numberOf(need.actual);
  const needBaseline = numberOf(need.baseline);
  let needRow: React.ReactNode = null;
  if (needActual != null) {
    const reasons = needReasons(need, t);
    const usual =
      needBaseline != null && needBaseline !== needActual
        ? t('sleep.night.needUsual', {
            defaultValue: 'Usually {{baseline}}',
            baseline: formatSleepDuration(needBaseline * 60, t),
          })
        : null;
    needRow = (
      <Row
        testID="sleep-night-need"
        label={t('sleep.night.sleepNeed', { defaultValue: 'Sleep need' })}
        value={formatSleepDuration(needActual * 60, t)}
        detail={
          [usual, reasons].filter(Boolean).join(' · ') ||
          t('sleep.night.needNoAdjustments', {
            defaultValue: 'Your usual need, nothing moved it',
          })
        }
      />
    );
  }

  const otherRows: React.ReactNode[] = [];
  if (details.nap_seconds != null && details.nap_seconds > 0) {
    otherRows.push(
      <Row
        key="naps"
        testID="sleep-night-naps"
        label={t('sleep.night.naps', { defaultValue: 'Naps that day' })}
        value={formatSleepDuration(details.nap_seconds, t)}
      />
    );
  }
  const breathingCode = details.breathing_disruption_severity;
  if (breathingCode) {
    otherRows.push(
      <Row
        key="breathing"
        testID="sleep-night-breathing"
        label={t('sleep.night.breathingDisruptions', {
          defaultValue: 'Breathing variations',
        })}
        value={
          breathingCode.toUpperCase() === 'NONE'
            ? t('sleep.night.noneDetected', { defaultValue: 'None detected' })
            : (wordDeviceCode(breathingCode) ?? breathingCode)
        }
      />
    );
  }
  if (showSkinTemperature && details.skin_temp_deviation_c != null) {
    const delta = convertTemperatureDelta(
      details.skin_temp_deviation_c,
      temperatureUnit
    );
    const unit =
      temperatureUnit === 'fahrenheit'
        ? t('sleep.fahrenheitUnit', { defaultValue: '°F' })
        : t('sleep.celsiusUnit', { defaultValue: '°C' });
    otherRows.push(
      <Row
        key="skin"
        testID="sleep-night-skin-temp"
        label={t('sleep.skinTemperatureDeviation', {
          defaultValue: 'Skin temp. vs usual',
        })}
        value={`${delta > 0 ? '+' : ''}${formatLocalizedNumber(delta, {
          maximumFractionDigits: 1,
        })} ${unit}`}
      />
    );
  }
  if (trainingLoad != null) {
    otherRows.push(
      <Row
        key="load"
        testID="sleep-night-training-load"
        label={t('sleep.night.trainingLoadBefore', {
          defaultValue: 'Training load the day before',
        })}
        value={
          trainingLoad > 0
            ? whole(trainingLoad)
            : t('sleep.night.noTraining', { defaultValue: 'Rest day' })
        }
      />
    );
  }

  if (
    !feedback &&
    !insight &&
    partRows.length === 0 &&
    !needRow &&
    otherRows.length === 0
  ) {
    return null;
  }

  return (
    <View
      testID="sleep-night-details"
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
    >
      <Text className="text-base font-semibold text-text-primary">
        {t('sleep.night.garminTitle', { defaultValue: "Garmin's take" })}
      </Text>
      {feedback ? (
        <Text
          testID="sleep-night-feedback"
          className="text-lg font-semibold text-text-primary mt-1"
        >
          {feedback}
        </Text>
      ) : null}
      {insight ? (
        <Text
          testID="sleep-night-insight"
          className="text-sm text-text-secondary mt-0.5"
        >
          {insight}
        </Text>
      ) : null}
      {partRows.length > 0 ? (
        <>
          <SubHeading>
            {t('sleep.night.howRated', { defaultValue: 'How each part rated' })}
          </SubHeading>
          {partRows}
        </>
      ) : null}
      {needRow ? (
        <>
          <SubHeading>
            {t('sleep.night.tonight', { defaultValue: 'Tonight' })}
          </SubHeading>
          {needRow}
        </>
      ) : null}
      {otherRows.length > 0 ? (
        <>
          <SubHeading>
            {t('sleep.night.alsoThisNight', {
              defaultValue: 'Also this night',
            })}
          </SubHeading>
          {otherRows}
        </>
      ) : null}
    </View>
  );
};

export default SleepNightDetailsCard;
