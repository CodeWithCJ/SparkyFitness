import { useTranslation } from 'react-i18next';
import {
  COMPARE_METRICS,
  type CompareMetricKey,
  type CompareMode,
  type CompareQuestion,
  type CompareTimingChoice,
  isAskable,
  questionForMode,
  timingOf,
} from '@workspace/shared';
import { metricName, questionParts } from './compareCopy';
import { CompareMetricPicker, CompareTimingPicker } from './ComparePickers';

interface CompareSentenceProps {
  question: Partial<CompareQuestion>;
  onChange: (question: Partial<CompareQuestion>) => void;
  /** "Since a medication" was picked as the timing. */
  onPickMedication?: () => void;
}

type Slot = 'a' | 'b';

export function CompareSentence({
  question,
  onChange,
  onPickMedication,
}: CompareSentenceProps) {
  const { t } = useTranslation();
  const mode: CompareMode = question.choice
    ? timingOf(question.choice).mode
    : 'day';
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

  const words = (text: string) => (
    <span className="text-lg text-foreground">{text}</span>
  );

  const metricPicker = (slot: Slot) => (
    <CompareMetricPicker
      metric={question[slot]}
      label={parts[slot]}
      title={
        slot === 'a'
          ? t('compareReport.sentence.firstTitle', 'First thing')
          : t('compareReport.sentence.secondTitle', 'Second thing')
      }
      mode={mode}
      exclude={question[slot === 'a' ? 'b' : 'a']}
      onChange={(key) => chooseMetric(slot, key)}
    />
  );
  const timingPicker = (
    <CompareTimingPicker
      value={question.choice}
      label={parts.timing}
      onChange={chooseTiming}
      onPickMedication={onPickMedication}
    />
  );

  // A weekly question needs both metrics to have a weekly form.
  const dayOnly =
    question.choice &&
    mode === 'week' &&
    !isAskable(question) &&
    [question.a, question.b].find(
      (key) => key && COMPARE_METRICS[key].weekly === null
    );

  return (
    <div className="space-y-2">
      {mode === 'since' ? (
        // "Since I started [X] regularly, has [Y] changed?" The "Since" is the
        // timing picker, so the person can switch back to day or week.
        <div className="flex flex-wrap items-center gap-2">
          {timingPicker}
          {words(t('compareReport.sentence.iStarted', 'I started'))}
          {metricPicker('a')}
          {words(t('compareReport.sentence.regularlyHas', 'regularly, has'))}
          {metricPicker('b')}
          {words(t('compareReport.sentence.changed', 'changed?'))}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {words(t('compareReport.sentence.does', 'Does'))}
          {metricPicker('a')}
          {words(t('compareReport.sentence.goWith', 'go with'))}
          {metricPicker('b')}
          {timingPicker}
          {words(t('compareReport.sentence.questionMark', '?'))}
        </div>
      )}
      {dayOnly && (
        <p className="text-sm text-muted-foreground">
          {t('compareReport.dayOnly', {
            defaultValue: '{{metric}} can only be compared by day',
            metric: metricName(dayOnly, t),
          })}
        </p>
      )}
    </div>
  );
}
