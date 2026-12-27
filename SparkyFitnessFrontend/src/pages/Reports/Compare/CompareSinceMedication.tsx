import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  clampSinceStart,
  otherMarksCompared,
  type CompareMedicationMark,
  type CompareMetricKey,
  type CompareSinceMedicationResponse,
  type CompareTimingChoice,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useCompareSinceMedication } from '@/hooks/Reports/useCompare';
import { useMarkChangeText } from '@/hooks/Reports/useMarkLabel';
import { useMedications } from '@/hooks/useMedications';
import { CompareMetricPicker, CompareTimingPicker } from './ComparePickers';
import { CompareSinceAnswer } from './CompareSinceAnswer';
import { CompareSinceChart } from './CompareSinceChart';
import { CompareSinceControls } from './CompareSinceControls';
import { questionParts } from './compareCopy';

interface CompareSinceMedicationProps {
  /** The outcome already picked in the question this one replaces. */
  initialOutcome: CompareMetricKey | undefined;
  today: string;
  /** Another timing was picked, so the question is about two metrics again. */
  onChangeTiming: (
    choice: CompareTimingChoice,
    outcome: CompareMetricKey | undefined
  ) => void;
}

/** "Since [medication] started or changed, has [outcome] changed?", with its answer. */
export const CompareSinceMedication = ({
  initialOutcome,
  today,
  onChangeTiming,
}: CompareSinceMedicationProps) => {
  const { t } = useTranslation();
  const { formatDateInUserTimezone } = usePreferences();
  const changeText = useMarkChangeText();
  const { data: medications, isLoading: medicationsLoading } = useMedications();
  const [medicationId, setMedicationId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState(initialOutcome);
  // A start belongs to its medication and a line to its outcome's scale.
  const [start, setStart] = useState<string | null>(null);
  const [line, setLine] = useState<number | null>(null);
  const [last, setLast] = useState<CompareSinceMedicationResponse>();

  const habitStart = start === null ? null : clampSinceStart(start, today);
  const answer = useCompareSinceMedication(
    medicationId && outcome
      ? {
          mode: 'sinceMedication',
          medicationId,
          b: outcome,
          ...(habitStart !== null && { habitStart }),
          ...(line !== null && { line }),
        }
      : null
  );
  if (answer.data && answer.data !== last) setLast(answer.data);
  // The controls keep the last answer for this pair while a new start or line loads.
  const kept =
    last && last.medication.id === medicationId && last.outcome.key === outcome
      ? last
      : undefined;

  const words = (text: string) => (
    <span className="text-lg text-foreground">{text}</span>
  );
  const nameOf = (medication: { name: string; display_name?: string | null }) =>
    medication.display_name || medication.name;
  const picked = medications?.find((m) => m.id === medicationId);
  const medicationTitle = t(
    'compareReport.sentence.medicationTitle',
    'Medication'
  );
  const medicationLabel = picked
    ? nameOf(picked)
    : t('compareReport.sentence.aMedication', 'a medication');
  const markText = (mark: CompareMedicationMark) =>
    `${changeText(mark)} · ${formatDateInUserTimezone(mark.date, 'PP')}`;
  const shownStart = habitStart ?? kept?.result.start ?? null;
  const others = answer.data
    ? otherMarksCompared(
        answer.data.medication.marks,
        answer.data.result,
        answer.data.medication.earlierMarks
      )
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <CompareTimingPicker
              value="sinceMedication"
              label={t('compareReport.sentence.since', 'Since')}
              onChange={(choice) => onChangeTiming(choice, outcome)}
            />
            <Select
              value={medicationId ?? ''}
              onValueChange={(id) => {
                setMedicationId(id);
                setStart(null);
              }}
            >
              <SelectTrigger
                aria-label={`${medicationTitle}: ${medicationLabel}`}
                disabled={!medications?.length}
                className={`h-9 w-auto gap-2 text-lg font-semibold ${
                  picked ? 'text-primary' : 'text-muted-foreground'
                }`}
              >
                <SelectValue placeholder={medicationLabel}>
                  {medicationLabel}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(medications ?? []).map((medication) => (
                  <SelectItem key={medication.id} value={medication.id}>
                    {nameOf(medication)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {words(
              t(
                'compareReport.sentence.medicationChangedHas',
                'started or changed, has'
              )
            )}
            <CompareMetricPicker
              metric={outcome}
              label={questionParts({ b: outcome, choice: 'sinceHabit' }, t).b}
              title={t('compareReport.sentence.secondTitle', 'Second thing')}
              mode="since"
              onChange={(key) => {
                setOutcome(key);
                setLine(null);
              }}
            />
            {words(t('compareReport.sentence.changed', 'changed?'))}
          </div>
          {!medicationsLoading && medications?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t(
                'compareReport.since.noMedications',
                'Add a medication and log its doses to use this.'
              )}
            </p>
          )}
          {kept && kept.medication.marks.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {kept.medication.marks.map((mark) => (
                <Button
                  key={`${mark.date}-${mark.kind}`}
                  size="sm"
                  variant={mark.date === shownStart ? 'default' : 'outline'}
                  aria-pressed={mark.date === shownStart}
                  onClick={() => setStart(mark.date)}
                >
                  {markText(mark)}
                </Button>
              ))}
            </div>
          )}
        </div>
        {medicationId && outcome && (
          <CompareSinceControls
            response={kept}
            outcome={outcome}
            today={today}
            habitStart={habitStart}
            line={line}
            onStartChange={setStart}
            onLineChange={setLine}
          />
        )}
      </div>

      {answer.isLoading && (
        <div>{t('compareReport.loading', 'Loading comparison...')}</div>
      )}
      {answer.isError && !answer.data && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-destructive">
            {t('compareReport.loadFailed', "Couldn't load this comparison")}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={answer.isFetching}
            onClick={() => void answer.refetch()}
          >
            {t('compareReport.screen.retry', 'Retry')}
          </Button>
        </div>
      )}
      {answer.data && (
        <div className="grid gap-6 lg:grid-cols-2">
          <CompareSinceAnswer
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
        </div>
      )}
    </div>
  );
};
