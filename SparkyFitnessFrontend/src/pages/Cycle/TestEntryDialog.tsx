import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  clockInZone,
  cycleTestResultsFor,
  CYCLE_TEST_MAX_NOTE_LENGTH,
  CYCLE_TEST_TYPES,
  localDateTimeToUtc,
  parseTcRatio,
  utcToLocalDateTimeInput,
  type CycleTestType,
  type SharedCycleTestEntry,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { TimeInput } from '@/components/ui/TimeInput';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useCreateTestEntry,
  useDeleteTestEntry,
  useUpdateTestEntry,
} from '@/hooks/useCycle';
import { cn } from '@/lib/utils';
import TestDisclaimer from './TestDisclaimer';
import { testResultLabel } from './testLabels';

interface TestEntryDialogProps {
  /** The day selected in the log. */
  date: string;
  /** The entry being edited, or null for a new one. */
  entry: SharedCycleTestEntry | null;
  onClose: () => void;
  onPositivePregnancyTest: (testDay: string) => void;
}

const choiceClass = (selected: boolean) =>
  cn(
    'rounded-xl border px-3 py-2 text-sm transition',
    selected
      ? 'border-primary bg-primary/10 font-medium'
      : 'border-transparent bg-muted/40 hover:bg-muted'
  );

export default function TestEntryDialog({
  date,
  entry,
  onClose,
  onPositivePregnancyTest,
}: TestEntryDialogProps) {
  const { t } = useTranslation();
  const { timezone, formatDate } = usePreferences();
  const [type, setType] = useState<CycleTestType>(entry?.test_type ?? 'opk');
  const [result, setResult] = useState<string | null>(entry?.result ?? null);
  const [initialTime] = useState(() =>
    entry
      ? utcToLocalDateTimeInput(entry.tested_at, timezone).slice(11)
      : clockInZone(timezone)
  );
  const [time, setTime] = useState(initialTime);
  const [ratio, setRatio] = useState(
    entry?.tc_ratio != null ? String(entry.tc_ratio) : ''
  );
  const [notes, setNotes] = useState(entry?.notes ?? '');

  const create = useCreateTestEntry();
  const update = useUpdateTestEntry();
  const remove = useDeleteTestEntry();
  const busy = create.isPending || update.isPending || remove.isPending;

  const parsedRatio = type === 'opk' ? parseTcRatio(ratio) : null;
  const ratioInvalid = parsedRatio === undefined;
  const canSave = !!result && !!time && !ratioInvalid && !busy;

  const save = () => {
    if (!result || !time || parsedRatio === undefined) return;
    const day = entry?.entry_date ?? date;
    const body = {
      entry_date: day,
      // An untouched time keeps its instant: rebuilding it from the clock can
      // move it after a timezone change or around a clock change.
      tested_at:
        entry && time === initialTime
          ? new Date(entry.tested_at).toISOString()
          : localDateTimeToUtc(`${day}T${time}`, timezone).toISOString(),
      test_type: type,
      result,
      tc_ratio: parsedRatio,
      notes: notes.trim() || null,
    };
    const onSuccess = () => {
      onClose();
      if (type === 'hpt' && result === 'positive') {
        onPositivePregnancyTest(day);
      }
    };
    if (entry) update.mutate({ id: entry.id, body }, { onSuccess });
    else create.mutate(body, { onSuccess });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {entry
              ? t('cycle.tests.editTitle', 'Edit test')
              : t('cycle.tests.addTitle', 'Add test')}
          </DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2">
          {CYCLE_TEST_TYPES.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={type === value}
              className={choiceClass(type === value)}
              onClick={() => {
                setType(value);
                setResult(null);
              }}
            >
              {value === 'opk'
                ? t('cycle.tests.ovulationLh', 'Ovulation (LH)')
                : t('cycle.tests.pregnancy', 'Pregnancy')}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">
            {t('cycle.tests.resultLabel', 'Result')}
          </p>
          <div className="flex flex-wrap gap-2">
            {cycleTestResultsFor(type).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={result === value}
                className={choiceClass(result === value)}
                onClick={() => setResult(value)}
              >
                {testResultLabel(value)}
              </button>
            ))}
          </div>
          {type === 'opk' && (
            <p className="text-xs text-muted-foreground">
              {t('cycle.tests.peakHint', 'Peak = positive (LH surge)')}
            </p>
          )}
        </div>

        <div className="flex justify-between text-sm">
          <span className="font-medium">{t('cycle.tests.date', 'Date')}</span>
          <span>{formatDate(entry?.entry_date ?? date)}</span>
        </div>

        <div className="space-y-1">
          <p id="cycle-test-time" className="text-sm font-medium">
            {t('cycle.tests.time', 'Time')}
          </p>
          <TimeInput
            aria-labelledby="cycle-test-time"
            value={time}
            onChange={setTime}
          />
        </div>

        {type === 'opk' && (
          <div className="space-y-1">
            <Label htmlFor="cycle-test-ratio">
              {t('cycle.tests.ratio', 'T/C ratio (optional)')}
            </Label>
            <Input
              id="cycle-test-ratio"
              inputMode="decimal"
              value={ratio}
              aria-invalid={ratioInvalid}
              onChange={(e) => setRatio(e.target.value)}
            />
            {ratioInvalid && (
              <p className="text-xs text-destructive">
                {t('cycle.tests.ratioError', 'Enter a number from 0 to 10.')}
              </p>
            )}
          </div>
        )}

        <div className="space-y-1">
          <Label htmlFor="cycle-test-note">
            {t('cycle.tests.note', 'Note')}
          </Label>
          <Textarea
            id="cycle-test-note"
            rows={2}
            maxLength={CYCLE_TEST_MAX_NOTE_LENGTH}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <TestDisclaimer />

        <div className="flex justify-between gap-3">
          <div>
            {entry && (
              <Button
                type="button"
                variant="outline"
                className="text-destructive"
                disabled={busy}
                onClick={() =>
                  remove.mutate(entry.id, { onSuccess: () => onClose() })
                }
              >
                {t('common.delete', 'Delete')}
              </Button>
            )}
          </div>
          <Button type="button" disabled={!canSave} onClick={save}>
            {t('common.save', 'Save')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
