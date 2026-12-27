import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  type CompareMetricKey,
  type CompareMode,
  type CompareTimingChoice,
  isCompareMetricKey,
} from '@workspace/shared';

import BottomSheetPicker, { type PickerSection } from '../BottomSheetPicker';
import { compareMetricSections } from '../../constants/compareMetrics';
import { useMobileFeatures } from '../../hooks/useMobileFeatures';

/** The picker's value for "since a medication", which is not one of a metric pair's timings. */
const SINCE_MEDICATION = 'sinceMedication';

interface SentenceChipProps {
  label: string;
  /** False while nothing is chosen, which shows the label muted. */
  filled: boolean;
  onPress: () => void;
  /** What the chip sets, read before its label. */
  title: string;
}

/** A tappable word in the question. */
export const SentenceChip: React.FC<SentenceChipProps> = ({
  label,
  filled,
  onPress,
  title,
}) => (
  <TouchableOpacity
    onPress={onPress}
    activeOpacity={0.7}
    accessibilityRole="button"
    accessibilityLabel={`${title}: ${label}`}
    className="bg-raised rounded-lg px-2.5 py-1 mx-1 my-0.5"
  >
    <Text
      className={`text-lg font-semibold ${
        filled ? 'text-accent-primary' : 'text-text-muted'
      }`}
    >
      {label}
    </Text>
  </TouchableOpacity>
);

interface CompareMetricPickerProps {
  metric: CompareMetricKey | undefined;
  /** The metric as the sentence words it. */
  label: string | undefined;
  title: string;
  mode: CompareMode;
  onSelect: (key: CompareMetricKey) => void;
}

/**
 * One metric of a question. A feature turned off here (mindfulness) takes its metrics out
 * of the picker; one already picked keeps its words.
 */
export const CompareMetricPicker: React.FC<CompareMetricPickerProps> = ({
  metric,
  label,
  title,
  mode,
  onSelect,
}) => {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  return (
    <BottomSheetPicker<CompareMetricKey | ''>
      value={metric ?? ''}
      sections={compareMetricSections(t, mode, isEnabled)}
      title={title}
      onSelect={(value) => {
        if (isCompareMetricKey(value)) onSelect(value);
      }}
      renderTrigger={({ onPress }) => (
        <SentenceChip
          label={
            label ??
            t('compareReport.sentence.something', {
              defaultValue: 'something',
            })
          }
          filled={metric !== undefined}
          onPress={onPress}
          title={title}
        />
      )}
    />
  );
};

type TimingValue = CompareTimingChoice | typeof SINCE_MEDICATION;

interface CompareTimingPickerProps {
  value: TimingValue | undefined;
  /** The timing as the sentence words it. */
  label: string | undefined;
  onSelect: (choice: CompareTimingChoice) => void;
  onPickMedication?: () => void;
}

export const CompareTimingPicker: React.FC<CompareTimingPickerProps> = ({
  value,
  label,
  onSelect,
  onPickMedication,
}) => {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  const timingSections: PickerSection<TimingValue>[] = [
    {
      title: t('compareReport.sentence.dayByDay', {
        defaultValue: 'Day by day',
      }),
      options: [
        {
          value: 'sameDay',
          label: t('compareReport.sentence.sameDay', {
            defaultValue: 'The same day',
          }),
        },
        {
          value: 'nextDay',
          label: t('compareReport.sentence.nextDay', {
            defaultValue: 'The next day',
          }),
        },
        {
          value: 'dayBefore',
          label: t('compareReport.sentence.dayBefore', {
            defaultValue: 'The day before',
          }),
        },
      ],
    },
    {
      title: t('compareReport.sentence.weekByWeek', {
        defaultValue: 'Week by week',
      }),
      options: [
        {
          value: 'sameWeek',
          label: t('compareReport.sentence.sameWeek', {
            defaultValue: 'The same week',
          }),
        },
        {
          value: 'nextWeek',
          label: t('compareReport.sentence.nextWeek', {
            defaultValue: 'The next week',
          }),
        },
      ],
    },
    {
      title: t('compareReport.sentence.sinceHabit', {
        defaultValue: 'Since a habit started',
      }),
      options: [
        {
          value: 'sinceHabit',
          label: t('compareReport.sentence.beforeVsSince', {
            defaultValue: 'Before vs. since',
          }),
        },
      ],
    },
  ];
  if (value === SINCE_MEDICATION || isEnabled('medications')) {
    timingSections.push({
      title: t('compareReport.sentence.sinceMedication', {
        defaultValue: 'Since a medication',
      }),
      options: [
        {
          value: SINCE_MEDICATION,
          label: t('compareReport.sentence.medicationChanged', {
            defaultValue: 'Started, changed or stopped',
          }),
        },
      ],
    });
  }
  const title = t('compareReport.sentence.timingTitle', {
    defaultValue: 'When',
  });
  return (
    <BottomSheetPicker<TimingValue>
      value={value ?? 'sameDay'}
      sections={timingSections}
      title={title}
      onSelect={(picked) => {
        if (picked === SINCE_MEDICATION) onPickMedication?.();
        else onSelect(picked);
      }}
      renderTrigger={({ onPress }) => (
        <SentenceChip
          label={
            label ??
            t('compareReport.sentence.sometime', { defaultValue: 'some time' })
          }
          filled={value !== undefined}
          onPress={onPress}
          title={title}
        />
      )}
    />
  );
};
