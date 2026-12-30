import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  immunizationImportBody,
  immunizationImportProblem,
  isStillRecorded,
  needsReview,
  planImmunizationImport,
  todayInZone,
  type ImmunizationImportRow,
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
import { usePreferences } from '@/contexts/PreferencesContext';
import { toast } from '@/hooks/use-toast';
import {
  useImportImmunizations,
  useScanImmunizations,
} from '@/hooks/Immunizations/useImmunizations';
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_MAX_FILE_BYTES,
  DOCUMENT_MAX_PHOTO_BYTES,
  documentMimeType,
  readFileAsBase64,
} from '@/utils/documentFile';

interface ImmunizationImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const ImmunizationImportDialog = ({
  open,
  onOpenChange,
}: ImmunizationImportDialogProps) => {
  const { t } = useTranslation();
  const { timezone } = usePreferences();
  const scan = useScanImmunizations();
  const importRecords = useImportImmunizations();
  const fileInput = useRef<HTMLInputElement>(null);
  // Each picked file gets a number; a read or scan that finishes after a newer
  // pick (or a reset) is ignored, so its rows never replace the newer file's.
  const selection = useRef(0);

  const [rows, setRows] = useState<ImmunizationImportRow[] | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const reset = () => {
    selection.current += 1;
    setRows(null);
    setFileError(null);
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
          'immunizations.import.photoTooLarge',
          'That photo is too large to read (limit 6 MB). Try a smaller photo or a screenshot.'
        )
      );
      return;
    }
    if (file.size > DOCUMENT_MAX_FILE_BYTES) {
      setFileError(
        t(
          'immunizations.import.tooLarge',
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
      setFileError(
        t('immunizations.import.readFailed', 'Could not open that file.')
      );
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    if (stale()) return;
    try {
      const response = await scan.mutateAsync({ document, mimeType });
      if (stale()) return;
      setRows(planImmunizationImport(response.records));
    } catch (err) {
      if (!stale()) {
        const detail = err instanceof Error ? err.message : '';
        const message = t(
          'immunizations.import.scanFailed',
          'Could not read that record.'
        );
        setFileError(detail ? `${message} ${detail}` : message);
      }
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const today = todayInZone(timezone);
  const chosen = (rows ?? []).filter((row) => row.included);
  // What is being saved is what was sent; a change now would be lost.
  const isSaving = importRecords.isPending;
  const invalid = chosen.some((row) => immunizationImportProblem(row, today));

  const edit = (key: string, change: Partial<ImmunizationImportRow>) =>
    setRows(
      (current) =>
        current?.map((row) =>
          row.key === key ? { ...row, ...change } : row
        ) ?? null
    );

  const problemText = {
    name: t('immunizations.nameRequired', 'Enter the vaccine name.'),
    date: t('immunizations.dateRequired', 'Enter the date it was given.'),
    future: t(
      'immunizations.dateFuture',
      'The date given cannot be in the future.'
    ),
  };

  const save = async () => {
    const id = selection.current;
    try {
      const saved = await importRecords.mutateAsync(
        immunizationImportBody(chosen)
      );
      toast({
        title: t('immunizations.import.saved', {
          count: saved.created,
          defaultValue_one: 'Saved {{count}} immunization',
          defaultValue_other: 'Saved {{count}} immunizations',
        }),
      });
      if (id === selection.current) close(false);
    } catch {
      // The mutation's toast reports it; the review stays for another try.
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t('immunizations.import.cta', 'Import from a record')}
          </DialogTitle>
          <DialogDescription>
            {rows
              ? t(
                  'immunizations.import.editHint',
                  'Compare the names and dates with your record and correct them here. Vaccines you already have, and ones marked for a check, start unchecked.'
                )
              : t(
                  'immunizations.import.intro',
                  'Choose a vaccine record PDF, or a photo or screenshot of one. Your AI provider reads it and you review the vaccines before anything is saved. The file itself is not stored.'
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
              data-testid="immunization-file"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
            <Button
              onClick={() => fileInput.current?.click()}
              disabled={scan.isPending}
            >
              {scan.isPending
                ? t('immunizations.import.reading', 'Reading your record...')
                : t('immunizations.import.chooseFile', 'Choose a PDF or photo')}
            </Button>
            {fileError && (
              <p role="alert" className="text-sm text-destructive">
                {fileError}
              </p>
            )}
          </div>
        )}

        {rows && scan.data?.text_only && (
          <p role="status" className="text-sm text-amber-600">
            {t(
              'immunizations.import.textOnly',
              'Only the text of this PDF could be read. Vaccines shown in its images may be missing.'
            )}
          </p>
        )}

        {rows && (
          <ul className="divide-y rounded-md border">
            {rows.map((row) => {
              const { key, record } = row;
              const name = row.name.trim() || record.vaccine_name;
              const problem = row.included
                ? immunizationImportProblem(row, today)
                : null;
              const errorId = `imm-import-error-${key}`;
              const details = [
                record.dose_number &&
                  t('immunizations.doseShort', 'Dose {{n}}', {
                    n: record.dose_number,
                  }),
                record.administered_by,
                record.lot_number &&
                  t('immunizations.lotShort', 'Lot {{lot}}', {
                    lot: record.lot_number,
                  }),
              ].filter(Boolean);
              return (
                <li key={key} className="flex items-start gap-3 p-3">
                  <Checkbox
                    className="mt-3"
                    checked={row.included}
                    disabled={isSaving}
                    onCheckedChange={(checked) =>
                      edit(key, { included: checked === true })
                    }
                    aria-label={t(
                      'immunizations.import.include',
                      'Include {{name}}',
                      { name }
                    )}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap gap-2">
                      <Input
                        className="min-w-40 flex-1"
                        maxLength={200}
                        disabled={isSaving}
                        value={row.name}
                        onChange={(e) => edit(key, { name: e.target.value })}
                        aria-label={t(
                          'immunizations.import.nameFor',
                          'Vaccine name for {{name}}',
                          { name: record.vaccine_name }
                        )}
                        aria-invalid={problem === 'name'}
                        aria-describedby={problem ? errorId : undefined}
                      />
                      <Input
                        type="date"
                        className="w-40"
                        max={today}
                        disabled={isSaving}
                        value={row.date}
                        onChange={(e) => edit(key, { date: e.target.value })}
                        aria-label={t(
                          'immunizations.import.dateFor',
                          'Date given for {{name}}',
                          { name: record.vaccine_name }
                        )}
                        aria-invalid={
                          problem === 'date' || problem === 'future'
                        }
                        aria-describedby={problem ? errorId : undefined}
                      />
                    </div>
                    {details.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {details.join(' · ')}
                      </p>
                    )}
                    {isStillRecorded(row) && (
                      <p className="text-xs text-muted-foreground">
                        {t(
                          'immunizations.import.alreadyRecorded',
                          'Already recorded'
                        )}
                      </p>
                    )}
                    {needsReview(record) && (
                      <ul className="text-xs text-amber-600">
                        {record.administered_on === null && (
                          <li>
                            {t(
                              'immunizations.import.reason.noDate',
                              'No date could be read.'
                            )}
                          </li>
                        )}
                        {record.review_reasons?.includes('hard_to_read') && (
                          <li>
                            {t(
                              'immunizations.import.reason.hardToRead',
                              'Hard to read. Check the name and date.'
                            )}
                          </li>
                        )}
                        {record.review_reasons?.includes('out_of_order') && (
                          <li>
                            {t(
                              'immunizations.import.reason.outOfOrder',
                              'This date is out of order with the entries around it.'
                            )}
                          </li>
                        )}
                      </ul>
                    )}
                    {problem && (
                      <p
                        id={errorId}
                        role="alert"
                        className="text-xs text-destructive"
                      >
                        {problemText[problem]}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          {rows && (
            <Button
              onClick={() => void save()}
              disabled={
                chosen.length === 0 || invalid || importRecords.isPending
              }
            >
              {importRecords.isPending
                ? t('common.saving', 'Saving...')
                : t('immunizations.import.save', {
                    count: chosen.length,
                    defaultValue_one: 'Save {{count}} immunization',
                    defaultValue_other: 'Save {{count}} immunizations',
                  })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ImmunizationImportDialog;
