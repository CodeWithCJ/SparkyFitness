import { useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Loader2 } from 'lucide-react';
import {
  CYCLE_IMPORT_CSV_TEMPLATE,
  parseCycleImportFile,
  type CycleImportResponse,
  type CycleImportResult,
  type CycleImportSkipReason,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useImportCycleHistoryMutation } from '@/hooks/useCycle';

interface CycleHistoryImportProps {
  onDirtyChange?: (dirty: boolean) => void;
}

/** The most unmatched items the preview lists by name. */
const UNMATCHED_SHOWN = 12;

/**
 * Imports period history from Flo's data export (JSON) or a CSV (#1819).
 * The file is read here; the preview says what will be saved and what will be
 * kept only as note text, and nothing already logged is overwritten.
 */
const CycleHistoryImport = ({ onDirtyChange }: CycleHistoryImportProps) => {
  const { t } = useTranslation();
  const importMutation = useImportCycleHistoryMutation();
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<CycleImportResult | null>(null);
  const [readError, setReadError] = useState(false);
  const [keepUnmatched, setKeepUnmatched] = useState(true);
  const [saved, setSaved] = useState<CycleImportResponse | null>(null);
  // Replaces the file input after an import: a browser reports no change when
  // the file already in it is chosen again.
  const [inputKey, setInputKey] = useState(0);

  const skipReason = (reason: CycleImportSkipReason) => {
    const reasons: Record<CycleImportSkipReason, string> = {
      period_bad_start: t(
        'cycleImport.skip.periodBadStart',
        'Periods with an unreadable start date'
      ),
      period_ends_before_start: t(
        'cycleImport.skip.periodEndsBeforeStart',
        'Periods that end before they start'
      ),
      period_too_long: t(
        'cycleImport.skip.periodTooLong',
        'Periods longer than 15 days (only the first 15 days are imported)'
      ),
      bad_date: t(
        'cycleImport.skip.badDate',
        'Entries with an unreadable date'
      ),
      no_category: t('cycleImport.skip.noCategory', 'Entries with no type'),
      future_date: t('cycleImport.skip.futureDate', 'Days in the future'),
    };
    return reasons[reason];
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setSaved(null);
    importMutation.reset();
    if (!file) return;
    setFileName(file.name);
    const result = parseCycleImportFile(await file.text());
    setReadError(!result || result.days.length === 0);
    setPreview(result && result.days.length > 0 ? result : null);
    onDirtyChange?.(Boolean(result && result.days.length > 0));
  };

  const downloadTemplate = () => {
    const blob = new Blob([CYCLE_IMPORT_CSV_TEMPLATE], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'cycle-import-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = () => {
    if (!preview) return;
    importMutation.mutate(
      {
        format: preview.format,
        keepUnmatchedAsNotes: keepUnmatched,
        days: preview.days,
      },
      {
        onSuccess: (result) => {
          setSaved(result);
          setPreview(null);
          setInputKey((key) => key + 1);
          onDirtyChange?.(false);
        },
      }
    );
  };

  const days = preview?.days ?? [];
  const firstDay = days[0]?.date;
  const lastDay = days[days.length - 1]?.date;
  const count = (pick: (d: CycleImportResult['days'][number]) => number) =>
    days.reduce((sum, d) => sum + pick(d), 0);

  return (
    <div className="space-y-6">
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>
          {t(
            'cycleImport.intro',
            "Bring your period history from another app. Choose the JSON file Flo sends when you ask it for your data (unzip it first), or a CSV file with dates as YYYY-MM-DD. Nothing you've already logged is changed."
          )}
        </p>
        <Button
          variant="link"
          className="h-auto p-0"
          onClick={downloadTemplate}
        >
          <Download className="mr-1 h-4 w-4" />
          {t('cycleImport.downloadTemplate', 'Download the CSV template')}
        </Button>
      </div>

      <div className="space-y-2">
        <Label htmlFor="cycle-import-file">
          {t('cycleImport.chooseFile', 'File (Flo .json or .csv)')}
        </Label>
        <Input
          key={inputKey}
          id="cycle-import-file"
          type="file"
          accept=".json,.csv,.txt,application/json,text/csv"
          onChange={handleFile}
        />
        {readError && (
          <p role="alert" className="text-sm text-destructive">
            {t(
              'cycleImport.unreadable',
              "{{file}} isn't a Flo export or a CSV with a date column, or it has no days to import.",
              { file: fileName ?? '' }
            )}
          </p>
        )}
      </div>

      {preview && (
        <div className="space-y-4 rounded-md border p-4">
          <h4 className="font-medium">
            {preview.format === 'flo'
              ? t('cycleImport.previewFlo', 'Flo export')
              : t('cycleImport.previewCsv', 'CSV file')}
          </h4>
          <ul className="grid gap-1 text-sm sm:grid-cols-2">
            <li>
              {t('cycleImport.range', '{{count}} days, {{from}} to {{to}}', {
                count: days.length,
                from: firstDay,
                to: lastDay,
              })}
            </li>
            <li>
              {t('cycleImport.periods', 'Periods: {{count}}', {
                count: preview.periodCount,
              })}
            </li>
            <li>
              {t('cycleImport.flowDays', 'Days with flow: {{count}}', {
                count: count((d) => (d.flow ? 1 : 0)),
              })}
            </li>
            <li>
              {t('cycleImport.symptoms', 'Symptoms: {{count}}', {
                count: count((d) => d.symptoms.length),
              })}
            </li>
            <li>
              {t('cycleImport.moods', 'Days with a mood: {{count}}', {
                count: count((d) => (d.moods.length > 0 ? 1 : 0)),
              })}
            </li>
            <li>
              {t(
                'cycleImport.tests',
                'Ovulation and pregnancy tests: {{count}}',
                {
                  count: count(
                    (d) => (d.opk ? 1 : 0) + (d.pregnancyTest ? 1 : 0)
                  ),
                }
              )}
            </li>
            <li>
              {t(
                'cycleImport.bodySigns',
                'Discharge and sex drive: {{count}}',
                {
                  count: count(
                    (d) =>
                      (d.cervicalMucus ? 1 : 0) +
                      (d.discharge ? 1 : 0) +
                      (d.libido ? 1 : 0)
                  ),
                }
              )}
            </li>
          </ul>

          {preview.unmatched.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">
                {t(
                  'cycleImport.unmatchedTitle',
                  'Logged in the file but not tracked in SparkyFitness'
                )}
              </p>
              <ul className="text-sm text-muted-foreground">
                {preview.unmatched.slice(0, UNMATCHED_SHOWN).map((item) => (
                  <li key={item.name}>
                    {t('cycleImport.unmatchedItem', '{{name}} × {{count}}', {
                      name: item.name,
                      count: item.count,
                    })}
                  </li>
                ))}
                {preview.unmatched.length > UNMATCHED_SHOWN && (
                  <li>
                    {t('cycleImport.unmatchedMore', 'and {{count}} more', {
                      count: preview.unmatched.length - UNMATCHED_SHOWN,
                    })}
                  </li>
                )}
              </ul>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="cycle-import-keep-unmatched"
                  checked={keepUnmatched}
                  onCheckedChange={(checked) =>
                    setKeepUnmatched(checked === true)
                  }
                />
                <Label htmlFor="cycle-import-keep-unmatched">
                  {t(
                    'cycleImport.keepUnmatched',
                    "Keep these in each day's note"
                  )}
                </Label>
              </div>
            </div>
          )}

          {preview.skipped.length > 0 && (
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {t('cycleImport.skippedTitle', 'Left out')}
              </p>
              <ul className="text-sm text-muted-foreground">
                {preview.skipped.map((item) => (
                  <li key={item.reason}>
                    {t('cycleImport.skippedItem', '{{reason}}: {{count}}', {
                      reason: skipReason(item.reason),
                      count: item.count,
                    })}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Button onClick={handleImport} disabled={importMutation.isPending}>
            {importMutation.isPending && (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            )}
            {t('cycleImport.import', 'Import {{count}} days', {
              count: days.length,
            })}
          </Button>
          {importMutation.isError && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'cycleImport.failed',
                'The import failed and nothing was saved. Please try again.'
              )}
            </p>
          )}
        </div>
      )}

      {saved && (
        <div role="status" className="space-y-1 rounded-md border p-4 text-sm">
          <p className="font-medium">
            {t('cycleImport.done', 'Import finished')}
          </p>
          <p>
            {t(
              'cycleImport.doneSummary',
              'Added {{flowDays}} days with flow, {{symptoms}} symptoms, {{moods}} moods, {{tests}} tests, {{bodySigns}} discharge or sex-drive entries and {{notes}} notes.',
              saved
            )}
          </p>
          {saved.keptExisting > 0 && (
            <p className="text-muted-foreground">
              {t(
                'cycleImport.keptExisting',
                '{{count}} values were already logged and were kept as they were.',
                { count: saved.keptExisting }
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default CycleHistoryImport;
