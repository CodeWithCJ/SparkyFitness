import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  labImportBody,
  labImportAliases,
  planLabImport,
  rememberLabImportUnits,
  isDayString,
  todayInZone,
  type ImportLabReportBody,
  type LabImportEdit,
  type LabImportRow,
  type LabMarker,
  type LabMarkerLabels,
  type LabReportScanResponse,
  type LabReportScanResult,
  type LabSex,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePreferences } from '@/contexts/PreferencesContext';
import { generateClientId } from '@/utils/generateClientId';
import { toast } from '@/hooks/use-toast';
import {
  saveMayHaveLanded,
  useImportLabReport,
  useLabMarkerAliases,
  useLabMarkerNames,
  useScanLabReport,
} from '@/hooks/Labs/useLabResults';
import { exactLabValue, formatLabRange, labNumber } from './labFormat';
import LabImportRowEditor, { LabMarkerSourceBadge } from './LabImportRowEditor';
import { LabFastingBadge, LabFastingControl } from './LabFastingControl';
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_MAX_FILE_BYTES,
  DOCUMENT_MAX_PHOTO_BYTES,
  documentMimeType,
  readFileAsBase64,
} from '@/utils/documentFile';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LabImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  markers: LabMarker[];
  labels: LabMarkerLabels;
  sex: LabSex | null;
}

const LabImportDialog = ({
  open,
  onOpenChange,
  markers,
  labels,
  sex,
}: LabImportDialogProps) => {
  const { t } = useTranslation();
  const { timezone } = usePreferences();
  const scan = useScanLabReport();
  const importReport = useImportLabReport();
  const fileInput = useRef<HTMLInputElement>(null);
  // Each picked file gets a number; a read or scan that finishes after a newer
  // pick (or a reset) is ignored, so its rows never replace the newer report's.
  const selection = useRef(0);

  const [results, setResults] = useState<LabReportScanResult[] | null>(null);
  // Marker, unit and range corrections made in the review, by row key.
  const [edits, setEdits] = useState<Record<string, LabImportEdit>>({});
  // Keep the opening scale even if a refetch changes the live preview.
  const [editing, setEditing] = useState<LabImportRow | null>(null);
  const aliases = useLabMarkerAliases();
  const markerNames = useLabMarkerNames();
  const aliasLookups = useMemo(
    () => labImportAliases(aliases.data, markerNames.data, aliases.isSuccess),
    [aliases.isSuccess, aliases.data, markerNames.data]
  );
  const plannedRows = useMemo(
    () =>
      results
        ? planLabImport(results, markers, labels, sex, edits, aliasLookups)
        : null,
    [results, markers, labels, sex, edits, aliasLookups]
  );
  // Rows the person unticked. A blocked row is left out until a correction
  // unblocks it, its own or another row's, and then counts again.
  const [leftOut, setLeftOut] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [labName, setLabName] = useState('');
  const [fasting, setFasting] = useState<boolean | null>(null);
  const [date, setDate] = useState(todayInZone(timezone));
  // The report's date was not read, so the date shown is only today's.
  const [dateNotRead, setDateNotRead] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  // One key per reviewed report, sent with every try to save it.
  const [requestId, setRequestId] = useState<string | null>(null);
  // After a save that may have been stored, the review is locked: a retry
  // must send exactly what was sent, or the server would return the earlier
  // report under the same key and drop the changes. Choosing the report again
  // starts a new review with a new key.
  const [locked, setLocked] = useState(false);
  // What that save sent. A retry sends it again as it was, even if the
  // markers or the profile have changed what the rows would plan to.
  const [sentBody, setSentBody] = useState<ImportLabReportBody | null>(null);
  // The rows that body was made from. A locked review shows them, so a marker
  // refetched in the meantime does not show a range the retry does not send.
  const [sentRows, setSentRows] = useState<LabImportRow[] | null>(null);
  if (plannedRows && !locked) {
    const remembered = rememberLabImportUnits(plannedRows, edits);
    if (remembered !== edits) setEdits(remembered);
  }
  const rows = (locked && sentRows) || plannedRows;
  // While a save is under way, or after one that may have been stored, the
  // rows cannot be changed: the report being saved is the one on screen.
  const frozen = locked || importReport.isPending;

  const reset = () => {
    selection.current += 1;
    setResults(null);
    setEdits({});
    setEditing(null);
    setLeftOut({});
    setValues({});
    setLabName('');
    setFasting(null);
    setDateNotRead(false);
    setFileError(null);
    setLocked(false);
    setSentBody(null);
    setSentRows(null);
    scan.reset();
  };

  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const id = ++selection.current;
    const stale = () => id !== selection.current;
    setFileError(null);
    const mimeType = documentMimeType(file);
    if (mimeType.startsWith('image/') && file.size > DOCUMENT_MAX_PHOTO_BYTES) {
      setFileError(
        t(
          'labs.import.photoTooLarge',
          'That photo is too large to read (limit 6 MB). Try a smaller photo or a screenshot.'
        )
      );
      return;
    }
    if (file.size > DOCUMENT_MAX_FILE_BYTES) {
      setFileError(
        t(
          'labs.import.tooLarge',
          'That file is too large to read (limit 14 MB).'
        )
      );
      return;
    }
    let document: string;
    try {
      document = await readFileAsBase64(file);
    } catch {
      if (stale()) return;
      setFileError(t('labs.import.readFailed', 'Could not open that file.'));
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    if (stale()) return;
    try {
      const response: LabReportScanResponse = await scan.mutateAsync({
        document,
        mimeType,
      });
      // Read the merged and renamed names now: the lists this render had when
      // the file was picked may not have loaded yet. A failed read gives none.
      const [aliasList, nameList] = await Promise.all([
        aliases.refetch({ cancelRefetch: false }),
        markerNames.refetch({ cancelRefetch: false }),
      ]);
      if (stale()) return;
      const planned = planLabImport(
        response.report.results,
        markers,
        labels,
        sex,
        {},
        labImportAliases(aliasList.data, nameList.data, aliasList.isSuccess)
      );
      setResults(response.report.results);
      setEdits(rememberLabImportUnits(planned, {}));
      setEditing(null);
      // randomUUID needs HTTPS; generateClientId falls back to
      // getRandomValues, so a plain-HTTP self-host gets a key too. Without any
      // crypto it is not a UUID, and the import is sent without a key.
      const key = generateClientId();
      setRequestId(UUID_PATTERN.test(key) ? key : null);
      setLeftOut({});
      setValues(
        Object.fromEntries(
          planned.map((r) => [r.key, labNumber(r.result.value)])
        )
      );
      setLabName(response.report.lab_name ?? '');
      setDate(response.report.collected_on ?? todayInZone(timezone));
      setDateNotRead(response.report.collected_on === null);
      setFasting(response.report.fasting ?? null);
    } catch (err) {
      // Reported here, not by a toast, so a scan the person has moved on from
      // (a newer pick, or the dialog closed) says nothing.
      if (!stale()) {
        const detail = err instanceof Error ? err.message : '';
        const message = t(
          'labs.import.scanFailed',
          'Could not read that report.'
        );
        setFileError(detail ? `${message} ${detail}` : message);
      }
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const chosen = (rows ?? []).filter(
    (row) => !leftOut[row.key] && row.blocked === null
  );
  // An untouched row keeps the scanned number exactly; an edited one is parsed.
  const parsed = Object.fromEntries(
    chosen.map((row) => [
      row.key,
      exactLabValue(values[row.key] ?? '', row.result.value),
    ])
  );
  const invalid = chosen.some((row) => parsed[row.key] === null);
  const badDate = !isDayString(date);
  const future = !badDate && date > todayInZone(timezone);

  const save = async () => {
    const body =
      (locked && sentBody) ||
      labImportBody(chosen, {
        labName: labName.trim() || null,
        date,
        values: parsed as Record<string, number>,
        fasting,
        clientRequestId: requestId ?? undefined,
      });
    const id = selection.current;
    try {
      const saved = await importReport.mutateAsync(body);
      toast({
        title: t('labs.import.saved', {
          count: saved.results.length,
          defaultValue_one: 'Saved {{count}} result',
          defaultValue_other: 'Saved {{count}} results',
        }),
      });
      // A different report picked while this one was saving stays on screen.
      if (id === selection.current) close(false);
    } catch (error) {
      // The mutation's toast reports it; the review stays for another try. A
      // different report picked while this one was saving is not locked.
      if (saveMayHaveLanded(error) && id === selection.current) {
        setSentBody(body);
        setSentRows(rows);
        setLocked(true);
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t('labs.import.cta', 'Import from a report')}
          </DialogTitle>
          <DialogDescription>
            {rows
              ? t(
                  'labs.import.editHintWeb',
                  'Check each value, unit and reference range against your report. Select a measurement to correct it. Results without a unit stay in history. They appear on the chart only when a custom marker and all its results have no unit.'
                )
              : t(
                  'labs.import.introWeb',
                  'Choose a lab report PDF, or a photo or screenshot of one. Your AI provider reads it and you review the results before anything is saved. The report itself is not stored.'
                )}
          </DialogDescription>
        </DialogHeader>

        {!rows && (
          <div className="space-y-3">
            <input
              ref={fileInput}
              type="file"
              accept={DOCUMENT_ACCEPT}
              className="hidden"
              data-testid="lab-report-file"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
            <Button
              onClick={() => fileInput.current?.click()}
              disabled={scan.isPending}
            >
              {scan.isPending
                ? t('labs.import.reading', 'Reading your report...')
                : t('labs.import.chooseFile', 'Choose a PDF or photo')}
            </Button>
            {fileError && (
              <p role="alert" className="text-sm text-destructive">
                {fileError}
              </p>
            )}
          </div>
        )}

        {rows && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="import-lab">{t('labs.labName', 'Lab')}</Label>
                <Input
                  id="import-lab"
                  disabled={frozen}
                  value={labName}
                  onChange={(e) => setLabName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="import-date">
                  {t('labs.date', 'Date of test')}
                </Label>
                <Input
                  id="import-date"
                  type="date"
                  disabled={frozen}
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setDateNotRead(false);
                  }}
                />
                {dateNotRead && (
                  <p role="status" className="text-xs text-amber-600">
                    {t(
                      'labs.import.dateNotRead',
                      'The test date could not be read, so this is today. Check it against your report.'
                    )}
                  </p>
                )}
                {badDate && (
                  <p role="alert" className="text-xs text-destructive">
                    {t('labs.dateInvalid', 'Enter the date of the test.')}
                  </p>
                )}
                {future && (
                  <p role="alert" className="text-xs text-destructive">
                    {t(
                      'labs.dateFuture',
                      'The test date cannot be in the future.'
                    )}
                  </p>
                )}
              </div>
            </div>
            <LabFastingControl
              id="import-fasting"
              label={t(
                'labs.fasting.reportLabel',
                'Were these samples taken fasting?'
              )}
              value={fasting}
              onChange={setFasting}
              disabled={frozen}
            />
            {fasting === null && rows?.some((row) => row.fasting !== null) && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'labs.fasting.rowHint',
                  'The report marks some results as fasting or not; they are saved that way. A choice above applies to every result.'
                )}
              </p>
            )}

            {locked && requestId && (
              <p role="status" className="text-sm text-muted-foreground">
                {t(
                  'labs.import.lockedAfterFailedSave',
                  'Saving did not finish, so this review is locked: Save again sends exactly the same report, and it is stored only once. To change values, choose the report again.'
                )}
              </p>
            )}
            {locked && !requestId && (
              <p role="alert" className="text-sm text-destructive">
                {t(
                  'labs.import.unconfirmedNoKey',
                  'Saving did not finish, and this browser cannot mark the report so that saving again stores it once. The report may still be saving. Close this window and check your lab results in a few minutes before importing anything again, so it is not saved twice.'
                )}
              </p>
            )}
            <ul className="divide-y rounded-md border">
              {rows.map((row) => (
                <li
                  key={row.key}
                  className="flex flex-wrap items-center gap-3 p-3"
                >
                  <Checkbox
                    checked={!leftOut[row.key] && row.blocked === null}
                    disabled={frozen || row.blocked !== null}
                    onCheckedChange={(on) =>
                      setLeftOut((prev) => ({
                        ...prev,
                        [row.key]: on !== true,
                      }))
                    }
                    aria-label={t(
                      'labs.import.includeRow',
                      'Include {{name}}',
                      {
                        name: row.title,
                      }
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      className="block max-w-full truncate text-left font-medium hover:underline"
                      disabled={frozen}
                      aria-expanded={editing?.key === row.key}
                      onClick={() =>
                        setEditing((open) =>
                          open?.key === row.key ? null : row
                        )
                      }
                      aria-label={t('labs.import.editRow', 'Edit {{name}}', {
                        name: row.title,
                      })}
                    >
                      {row.title}
                    </button>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <LabMarkerSourceBadge target={row.target} />
                      {fasting === null && (
                        <LabFastingBadge fasting={row.fasting} />
                      )}
                      <span>
                        {formatLabRange(row.range.low, row.range.high, '')}
                      </span>
                    </div>
                    {row.blocked === 'duplicate' && (
                      <p className="text-xs text-destructive">
                        {t(
                          'labs.import.blocked.duplicate',
                          'Already included from this report.'
                        )}
                      </p>
                    )}
                    {row.blocked === 'name_too_long' && (
                      <p className="text-xs text-destructive">
                        {t(
                          'labs.import.blocked.nameTooLong',
                          'This name is too long for a marker. Pick a marker, or search for a shorter name and add it.'
                        )}
                      </p>
                    )}
                    {row.blocked === 'unit_too_long' && (
                      <p className="text-xs text-destructive">
                        {t(
                          'labs.import.blocked.unitTooLong',
                          'This unit is too long. Shorten it to 40 characters or fewer.'
                        )}
                      </p>
                    )}
                    {row.warning === 'unit_differs' && (
                      <p className="text-xs text-amber-600">
                        {t(
                          'labs.import.warning.unit',
                          'Your earlier results use {{earlierUnit}}, but this report uses {{reportUnit}}. Units are not converted.',
                          { earlierUnit: row.earlierUnit, reportUnit: row.unit }
                        )}
                      </p>
                    )}
                  </div>
                  <Input
                    className="w-28"
                    inputMode="decimal"
                    // While the row's form is open, its value is changed there.
                    disabled={
                      frozen || row.blocked !== null || editing?.key === row.key
                    }
                    value={values[row.key] ?? ''}
                    aria-label={t(
                      'labs.import.valueFor',
                      'Result for {{name}}',
                      {
                        name: row.title,
                      }
                    )}
                    onChange={(e) =>
                      setValues((prev) => ({
                        ...prev,
                        [row.key]: e.target.value,
                      }))
                    }
                  />
                  <span className="w-20 text-sm text-muted-foreground">
                    {row.unit || t('labs.unknownUnit', 'Unit missing')}
                  </span>
                  {editing?.key === row.key && !frozen && (
                    <LabImportRowEditor
                      row={editing}
                      edit={edits[row.key] ?? {}}
                      value={values[row.key] ?? ''}
                      markers={markers}
                      labels={labels}
                      sex={sex}
                      aliases={aliasLookups}
                      onCancel={() => setEditing(null)}
                      onApply={(edit, value) => {
                        setEdits((prev) => ({ ...prev, [row.key]: edit }));
                        setValues((prev) => ({ ...prev, [row.key]: value }));
                        setEditing(null);
                      }}
                    />
                  )}
                </li>
              ))}
            </ul>
            {rows.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {t(
                  'labs.import.nothingFound',
                  'No results were found in that report.'
                )}
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          {rows && (
            <Button variant="outline" onClick={reset}>
              {t('labs.import.chooseAnother', 'Choose a different report')}
            </Button>
          )}
          {rows && (
            <Button
              onClick={() => void save()}
              disabled={
                chosen.length === 0 ||
                // Without a key a retry could store the report twice.
                (locked && !requestId) ||
                invalid ||
                badDate ||
                future ||
                importReport.isPending ||
                // A row form still open holds a correction not yet applied.
                editing !== null
              }
            >
              {t('labs.import.saveCount', {
                count: chosen.length,
                defaultValue_one: 'Save {{count}} result',
                defaultValue_other: 'Save {{count}} results',
              })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LabImportDialog;
