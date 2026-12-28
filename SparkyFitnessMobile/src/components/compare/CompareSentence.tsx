import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  type CompareMetricKey,
  type CompareMode,
  type CompareQuestion,
  type CompareTimingChoice,
  questionForMode,
  timingOf,
} from '@workspace/shared';

import { CompareMetricPicker, CompareTimingPicker } from './ComparePickers';
import { questionParts } from '../../utils/compareCopy';

interface CompareSentenceProps {
  question: Partial<CompareQuestion>;
  onChange: (question: Partial<CompareQuestion>) => void;
  /** "Since a medication" was picked as the timing. */
  onPickMedication?: () => void;
}

type Slot = 'a' | 'b';

const CompareSentence: React.FC<CompareSentenceProps> = ({
  question,
  onChange,
  onPickMedication,
}) => {
  const { t } = useTranslation();
  const mode: CompareMode = question.choice
    ? timingOf(question.choice).mode
    : 'day';

  // The chips read exactly as sentenceText does once every part is chosen.
  const parts = questionParts(question, t);

  const chooseMetric = (slot: Slot, key: CompareMetricKey) => {
    const other: Slot = slot === 'a' ? 'b' : 'a';
    // Picking the other side's metric swaps the two rather than blocking.
    if (question[other] === key) {
      onChange({ ...question, [slot]: key, [other]: question[slot] });
    } else {
      onChange({ ...question, [slot]: key });
    }
  };

  const chooseTiming = (choice: CompareTimingChoice) => {
    onChange(questionForMode({ ...question, choice }, timingOf(choice).mode));
  };

  const metricPicker = (slot: Slot) => (
    <CompareMetricPicker
      metric={question[slot]}
      label={parts[slot]}
      title={
        slot === 'a'
          ? t('compareReport.sentence.firstTitle', {
              defaultValue: 'First thing',
            })
          : t('compareReport.sentence.secondTitle', {
              defaultValue: 'Second thing',
            })
      }
      mode={mode}
      onSelect={(key) => chooseMetric(slot, key)}
    />
  );
  const timingPicker = (
    <CompareTimingPicker
      value={question.choice}
      label={parts.timing}
      onSelect={chooseTiming}
      onPickMedication={onPickMedication}
    />
  );
  const words = (text: string) => (
    <Text className="text-lg text-text-primary">{text}</Text>
  );

  // "Since I started [X] regularly, has [Y] changed?" The "Since" is the
  // timing chip, so the person can switch back to day or week.
  if (mode === 'since') {
    return (
      <View className="flex-row flex-wrap items-center">
        {timingPicker}
        {words(
          t('compareReport.sentence.iStarted', { defaultValue: 'I started' })
        )}
        {metricPicker('a')}
        {words(
          t('compareReport.sentence.regularlyHas', {
            defaultValue: 'regularly, has',
          })
        )}
        {metricPicker('b')}
        {words(
          t('compareReport.sentence.changed', { defaultValue: 'changed?' })
        )}
      </View>
    );
  }

  return (
    <View className="flex-row flex-wrap items-center">
      {words(t('compareReport.sentence.does', { defaultValue: 'Does' }))}
      {metricPicker('a')}
      {words(t('compareReport.sentence.goWith', { defaultValue: 'go with' }))}
      {metricPicker('b')}
      {timingPicker}
      {words(t('compareReport.sentence.questionMark', { defaultValue: '?' }))}
    </View>
  );
};

export default CompareSentence;
