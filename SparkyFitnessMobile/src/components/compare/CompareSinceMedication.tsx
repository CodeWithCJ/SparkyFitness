import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  clampSinceStart,
  type CompareMedicationMark,
  type CompareMetricKey,
  type CompareSinceMedicationResponse,
  type CompareTimingChoice,
  otherMarksCompared,
} from '@workspace/shared';

import BottomSheetPicker from '../BottomSheetPicker';
import { useCompareSinceMedication } from '../../hooks/useCompare';
import { useMedications } from '../../hooks/useMedications';
import { questionParts } from '../../utils/compareCopy';
import { markChangeText } from '../../utils/customReportMarks';
import { formatDateWithYear } from '../../utils/dayLabel';
import {
  CompareMetricPicker,
  CompareTimingPicker,
  SentenceChip,
} from './ComparePickers';
import CompareSinceCard from './CompareSinceCard';
import CompareSinceChart from './CompareSinceChart';
import CompareSinceRows from './CompareSinceRows';

interface CompareSinceMedicationProps {
  /** The outcome already picked in the question this one replaces. */
  initialOutcome: CompareMetricKey | undefined;
  today: string;
  /** Another timing was picked, so the question is about two metrics again. */
  onChangeTiming: (
    choice: CompareTimingChoice,
    outcome: CompareMetricKey | undefined
  ) => void;
  /** Too old, failed or still loading; null once there is an answer to show. */
  renderState: (
    state: ReturnType<typeof useCompareSinceMedication>
  ) => React.ReactNode;
}

/** "Since [medication] started or changed, has [outcome] changed?", with its answer. */
const CompareSinceMedication: React.FC<CompareSinceMedicationProps> = ({
  initialOutcome,
  today,
  onChangeTiming,
  renderState,
}) => {
  const { t } = useTranslation();
  const {
    data: medications,
    isLoading: medicationsLoading,
    isError: medicationsFailed,
    refetch: refetchMedications,
  } = useMedications();
  const [medicationId, setMedicationId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState(initialOutcome);
  // A start belongs to its medication and a line to its outcome's scale.
  const [start, setStart] = useState<string | null>(null);
  const [line, setLine] = useState<number | null>(null);
  const [last, setLast] = useState<CompareSinceMedicationResponse>();

  const habitStart = start === null ? null : clampSinceStart(start, today);
  const answer = useCompareSinceMedication(
    medicationId && outcome
      ? { medicationId, b: outcome, habitStart, line }
      : null
  );
  if (answer.data && answer.data !== last) setLast(answer.data);
  // The rows keep the last answer for this pair while a new start or line loads.
  const kept =
    last && last.medication.id === medicationId && last.outcome.key === outcome
      ? last
      : undefined;

  const options = (medications ?? []).map((m) => ({
    value: m.id,
    label: m.display_name || m.name,
  }));
  const picked = options.find((option) => option.value === medicationId);
  const medicationTitle = t('compareReport.sentence.medicationTitle', {
    defaultValue: 'Medication',
  });
  const words = (text: string) => (
    <Text className="text-lg text-text-primary">{text}</Text>
  );
  const markText = (mark: CompareMedicationMark) =>
    `${markChangeText(mark, t)} · ${formatDateWithYear(mark.date)}`;
  const shownStart = habitStart ?? kept?.result.start ?? null;
  const others = answer.data
    ? otherMarksCompared(
        answer.data.medication.marks,
        answer.data.result,
        answer.data.medication.earlierMarks
      )
    : [];

  const renderAnswer = () => {
    const state = renderState(answer);
    if (state || !answer.data) return state;
    return (
      <>
        <CompareSinceCard
          response={answer.data}
          note={
            others.length > 0
              ? t('compareReport.since.otherChanges', {
                  defaultValue:
                    'The days compared also include: {{changes}}. The averages mix more than one dose.',
                  changes: others.map(markText).join(', '),
                })
              : null
          }
        />
        <CompareSinceChart response={answer.data} />
      </>
    );
  };

  return (
    <>
      <View className="flex-row flex-wrap items-center">
        <CompareTimingPicker
          value="sinceMedication"
          label={t('compareReport.sentence.since', { defaultValue: 'Since' })}
          onSelect={(choice) => onChangeTiming(choice, outcome)}
        />
        <BottomSheetPicker<string>
          value={medicationId ?? ''}
          options={options}
          title={medicationTitle}
          onSelect={(id) => {
            setMedicationId(id);
            setStart(null);
          }}
          renderTrigger={({ onPress }) => (
            <SentenceChip
              label={
                picked?.label ??
                t('compareReport.sentence.aMedication', {
                  defaultValue: 'a medication',
                })
              }
              filled={picked !== undefined}
              onPress={onPress}
              title={medicationTitle}
            />
          )}
        />
        {words(
          t('compareReport.sentence.medicationChangedHas', {
            defaultValue: 'started or changed, has',
          })
        )}
        <CompareMetricPicker
          metric={outcome}
          label={questionParts({ b: outcome, choice: 'sinceHabit' }, t).b}
          title={t('compareReport.sentence.secondTitle', {
            defaultValue: 'Second thing',
          })}
          mode="since"
          onSelect={(key) => {
            setOutcome(key);
            setLine(null);
          }}
        />
        {words(
          t('compareReport.sentence.changed', { defaultValue: 'changed?' })
        )}
      </View>
      {medicationsFailed && !medications ? (
        <View className="mt-2 items-start">
          <Text className="text-sm text-text-muted">
            {t('compareReport.since.medicationsFailed', {
              defaultValue: "Couldn't load your medications.",
            })}
          </Text>
          <TouchableOpacity
            onPress={() => refetchMedications()}
            activeOpacity={0.7}
            accessibilityRole="button"
            className="mt-2 px-4 py-2 rounded-lg bg-raised"
          >
            <Text className="text-accent-primary text-sm font-semibold">
              {t('compareReport.screen.retry', { defaultValue: 'Retry' })}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {!medicationsLoading && medications?.length === 0 ? (
        <Text className="text-sm text-text-muted mt-2">
          {t('compareReport.since.noMedications', {
            defaultValue: 'Add a medication and log its doses to use this.',
          })}
        </Text>
      ) : null}
      {kept && kept.medication.marks.length > 0 ? (
        <View className="flex-row flex-wrap mt-2">
          {kept.medication.marks.map((mark) => {
            const selected = mark.date === shownStart;
            return (
              <TouchableOpacity
                key={`${mark.date}-${mark.kind}`}
                onPress={() => setStart(mark.date)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                className={`rounded-full border px-3 py-1.5 mr-2 mb-2 ${
                  selected ? 'border-accent-primary' : 'border-border-subtle'
                }`}
              >
                <Text
                  className={`text-sm ${
                    selected ? 'text-accent-primary' : 'text-text-secondary'
                  }`}
                >
                  {markText(mark)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}
      {medicationId && outcome ? (
        <>
          <View className="mt-3">
            <CompareSinceRows
              response={kept}
              outcome={outcome}
              today={today}
              habitStart={habitStart}
              line={line}
              onStartChange={setStart}
              onLineChange={setLine}
            />
          </View>
          {renderAnswer()}
        </>
      ) : null}
    </>
  );
};

export default CompareSinceMedication;
