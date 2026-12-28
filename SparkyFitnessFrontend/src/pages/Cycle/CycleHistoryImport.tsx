import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Loader2 } from 'lucide-react';
import {
  CYCLE_IMPORT_CSV_COLUMNS,
  CYCLE_IMPORT_CSV_TEMPLATE,
  CYCLE_IMPORT_MAX_DAYS,
  CYCLE_IMPORT_MAX_SYMPTOMS,
  DATE_FORMATS,
  MAX_CSV_FILE_SIZE_BYTES,
  parseCsv,
  parseCycleImportFile,
  suggestCycleCsvMapping,
  type CycleImportCsvColumn,
  type CycleImportCsvMapping,
  type CycleImportResponse,
  type CycleImportResult,
  type CycleImportSkipReason,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import CsvFormatBar from '@/components/CsvImport/CsvFormatBar';
import CsvFormatPreview from '@/components/CsvImport/CsvFormatPreview';
import CsvHeaderMappingDialog from '@/components/CsvImport/CsvHeaderMappingDialog';
import type { CsvFieldDescription } from '@/components/CsvImport/csvFieldDescriptions';
import { useCsvFormat } from '@/hooks/useCsvFormat';
import { useImportCycleHistoryMutation } from '@/hooks/useCycle';
import { detectCycleDateFormat, readCycleCsv } from '@/utils/cycleCsvImport';

interface CycleHistoryImportProps {
  onDirtyChange?: (dirty: boolean) => void;
}

/** The most unmatched items the preview lists by name. */
const UNMATCHED_SHOWN = 12;

const field = (column: CycleImportCsvColumn, fallback: string) => ({
  key: `cycleImport.field.${column}`,
  fallback,
});

/** What each column takes, shown beside it in the column dialog. */
const FIELD_DESCRIPTIONS: Record<CycleImportCsvColumn, CsvFieldDescription> = {
  date: field('date', 'Required. The day, in the date format chosen above.'),
  flow: field('flow', 'spotting, light, medium or heavy. yes means medium.'),
  symptoms: field('symptoms', 'Names such as cramps or headache, split by ;'),
  moods: field('moods', 'Names such as happy or sad, split by ;'),
  ovulation_test: field(
    'ovulation_test',
    'negative, low, high, peak or invalid.'
  ),
  pregnancy_test: field('pregnancy_test', 'negative, faint or positive.'),
  intercourse: field('intercourse', 'protected, unprotected or yes.'),
  notes: field('notes', 'Any text.'),
};

/**
 * Imports period history from Flo's data export (JSON) or a CSV (#1819).
 * The file is read here; the preview says what will be saved and what will be
 * kept only as note text, and nothing already logged is overwritten.
 */
const CycleHistoryImport = ({ onDirtyChange }: CycleHistoryImportProps) => {
  const { t } = useTranslation();
  const importMutation = useImportCycleHistoryMutation();
  const [fileName, setFileName] = useState<string | null>(null);
  const [floResult, setFloResult] = useState<CycleImportResult | null>(null);
  const [csvText, setCsvText] = useState<string | null>(null);
  // The columns the person chose; null while the guess is used.
  const [chosen, setChosen] = useState<CycleImportCsvMapping | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [showMapping, setShowMapping] = useState(false);
  // Columns we have no field for that the person does not want in the note.
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const csvFormat = useCsvFormat();
  // Which file choice is current, so a slow read of an earlier one is dropped.
  const selection = useRef(0);
  // Null while the format is worked out from the file.
  const [dateChoice, setDateChoice] = useState<string | null>(null);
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

  const table = useMemo(
    () =>
      csvText === null ? null : parseCsv(csvText.trim(), csvFormat.options),
    [csvText, csvFormat.options]
  );
  const mapping = useMemo(() => {
    if (!table) return {};
    // A new delimiter renames the columns, so an old choice no longer applies.
    const stillThere =
      chosen &&
      Object.values(chosen).every((header) => table.headers.includes(header));
    return stillThere ? chosen : suggestCycleCsvMapping(table.headers);
  }, [table, chosen]);
  const detected = useMemo(
    () =>
      detectCycleDateFormat(
        mapping.date
          ? (table?.rows ?? []).map((row) => row[mapping.date ?? ''] ?? '')
          : [],
        csvFormat.options.dateFormat ?? 'yyyy-MM-dd'
      ),
    [table, mapping, csvFormat.options.dateFormat]
  );
  const dateFormat = dateChoice ?? detected.dateFormat;
  const csvOptions = useMemo(
    () => ({ ...csvFormat.options, dateFormat }),
    [csvFormat.options, dateFormat]
  );
  const unusedHeaders = useMemo(
    () =>
      (table?.headers ?? []).filter(
        (header) => header && !Object.values(mapping).includes(header)
      ),
    [table, mapping]
  );
  const csvResult = useMemo(
    () =>
      csvText !== null && mapping.date
        ? readCycleCsv(
            csvText,
            csvOptions,
            mapping,
            unusedHeaders.filter((header) => !leftOut.includes(header))
          )
        : null,
    [csvText, csvOptions, mapping, unusedHeaders, leftOut]
  );
  const result = csvText !== null ? csvResult : floResult;
  const preview = result && result.days.length > 0 ? result : null;

  const openMapping = (current: CycleImportCsvMapping) => {
    setDraft({ ...current });
    setShowMapping(true);
  };

  const clearFile = () => {
    selection.current += 1;
    setFloResult(null);
    setCsvText(null);
    setChosen(null);
    setShowMapping(false);
    setLeftOut([]);
    setDateChoice(null);
    setReadError(false);
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    // Resetting now would lose track of the import that is still running.
    if (importMutation.isPending) return;
    const file = event.target.files?.[0];
    setSaved(null);
    importMutation.reset();
    clearFile();
    onDirtyChange?.(false);
    if (!file) return;
    setFileName(file.name);
    if (file.size > MAX_CSV_FILE_SIZE_BYTES) {
      setReadError(true);
      return;
    }
    const current = selection.current;
    const text = (await file.text()).trim();
    if (current !== selection.current) return;
    if (text.startsWith('{') || text.startsWith('[')) {
      const flo = parseCycleImportFile(text);
      if (!flo || flo.days.length === 0) {
        setReadError(true);
        return;
      }
      setFloResult(flo);
      onDirtyChange?.(true);
      return;
    }
    const options = csvFormat.resetForNewInput();
    const { headers, rows } = parseCsv(text, options);
    if (rows.length === 0) {
      setReadError(true);
      return;
    }
    setCsvText(text);
    onDirtyChange?.(true);
    // Ask when the date column, or everything but it, could not be named.
    const guess = suggestCycleCsvMapping(headers);
    if (!guess.date || Object.keys(guess).length < 2) openMapping(guess);
  };

  const confirmMapping = () => {
    const next: CycleImportCsvMapping = {};
    for (const column of CYCLE_IMPORT_CSV_COLUMNS) {
      if (draft[column]) next[column] = draft[column];
    }
    setChosen(next);
    setShowMapping(false);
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
          clearFile();
          setInputKey((key) => key + 1);
          onDirtyChange?.(false);
        },
      }
    );
  };

  const days = preview?.days ?? [];
  // The server refuses more than this, so say so before offering to import.
  const tooLarge =
    days.length > CYCLE_IMPORT_MAX_DAYS ||
    days.reduce((sum, day) => sum + day.symptoms.length, 0) >
      CYCLE_IMPORT_MAX_SYMPTOMS;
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
            "Bring your period history from another app. Choose the JSON file Flo sends when you ask it for your data (unzip it first), or a CSV file; you can pick its columns and date format. Nothing you've already logged is changed."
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
          accept=".json,.csv,.tsv,.txt,application/json,text/csv"
          disabled={importMutation.isPending}
          onChange={handleFile}
        />
        {readError && (
          <p role="alert" className="text-sm text-destructive">
            {t(
              'cycleImport.unreadable',
              "{{file}} isn't a Flo export or a CSV, or it has nothing to import.",
              { file: fileName ?? '' }
            )}
          </p>
        )}
      </div>

      {table && (
        <div className="space-y-3">
          <CsvFormatBar
            capabilities={{
              delimiter: true,
              decimal: false,
              quote: true,
              // The date format has its own control below, always in view.
              date: false,
            }}
            value={csvFormat.options}
            onChange={csvFormat.setOptions}
            detection={{
              delimiter: table.detectedDelimiter,
              delimiterFailed: table.delimiterDetectionFailed,
              decimal: table.decimal,
            }}
          />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Label htmlFor="cycle-import-date-format">
              {t('csvImport.dateLabel', 'Date format')}
            </Label>
            <Select value={dateFormat} onValueChange={setDateChoice}>
              <SelectTrigger id="cycle-import-date-format" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DATE_FORMATS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!dateChoice && detected.alternative && (
              <span className="text-muted-foreground">
                {t(
                  'cycleImport.ambiguousDates',
                  'These dates could also be {{format}}. Check the preview.',
                  { format: detected.alternative }
                )}
              </span>
            )}
          </div>
          <CsvFormatPreview
            headers={table.headers}
            rows={table.rows}
            options={csvOptions}
            decimalDetection={table.decimal}
            dateColumn={mapping.date}
            totalRowCount={table.rows.length}
          />
          <div className="space-y-3 text-sm">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => openMapping(mapping)}
            >
              {t('cycleImport.changeColumns', 'Choose columns')}
            </Button>
            {mapping.date && unusedHeaders.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="mb-2 text-muted-foreground">
                  {t(
                    'cycleImport.otherColumns',
                    "Other columns. Ticked ones are kept in each day's note."
                  )}
                </legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {unusedHeaders.map((header) => (
                    <label key={header} className="flex items-center gap-2">
                      <Checkbox
                        checked={!leftOut.includes(header)}
                        onCheckedChange={(checked) =>
                          setLeftOut((previous) =>
                            checked === true
                              ? previous.filter((name) => name !== header)
                              : [...previous, header]
                          )
                        }
                      />
                      {header}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </div>
          {!preview && (
            <p role="alert" className="text-sm text-destructive">
              {mapping.date
                ? t(
                    'cycleImport.noDays',
                    'No days could be read. Check the date format and the columns.'
                  )
                : t(
                    'cycleImport.needDateColumn',
                    'Choose which column holds the date.'
                  )}
            </p>
          )}
          <CsvHeaderMappingDialog
            open={showMapping}
            onOpenChange={setShowMapping}
            requiredHeaders={[...CYCLE_IMPORT_CSV_COLUMNS]}
            fileHeaders={table.headers}
            headerMapping={draft}
            onHeaderMappingChange={setDraft}
            onConfirm={confirmMapping}
            onCancel={() => setShowMapping(false)}
            confirmWhen={false}
            fieldDescriptions={FIELD_DESCRIPTIONS}
          />
        </div>
      )}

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

          {tooLarge && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'cycleImport.tooLarge',
                'This file is too large to import in one go (at most 10,000 days and 50,000 symptoms). Split it and import the parts.'
              )}
            </p>
          )}
          <Button
            onClick={handleImport}
            disabled={tooLarge || importMutation.isPending}
          >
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
                "The import didn't finish. Check your cycle history, then try again: importing twice adds nothing."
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
