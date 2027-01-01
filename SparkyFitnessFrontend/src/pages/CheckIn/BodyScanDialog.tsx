import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  bodyFatFromMasses,
  bodyScanDayValues,
  bodyScanImportBody,
  isBodyScanMass,
  isDayString,
  planBodyScanImport,
  todayInZone,
  type BodyCompositionScanResponse,
  type BodyScanDestination,
  type BodyScanField,
  type BodyScanMassUnit,
  type BodyScanRow,
  type CustomCategoriesResponse,
  type EnergyUnit,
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
import { toast } from '@/hooks/use-toast';
import {
  useCheckInMeasurementsForDate,
  useExistingCustomMeasurements,
} from '@/hooks/CheckIn/useCheckIn';
import {
  useImportBodyComposition,
  useScanBodyComposition,
} from '@/hooks/CheckIn/useBodyCompositionScan';
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_MAX_FILE_BYTES,
  DOCUMENT_MAX_PHOTO_BYTES,
  documentMimeType,
  readFileAsBase64,
} from '@/utils/documentFile';
import BodyScanDestinationPicker from './BodyScanDestinationPicker';

interface BodyScanDialogProps {
  onClose: () => void;
  categories: CustomCategoriesResponse[];
  /** The day open on the check-in page, used when the sheet shows none. */
  selectedDate: string;
}

interface Review {
  response: BodyCompositionScanResponse;
  /** The picture to compare with: the photo, or a scanned PDF's first page. */
  preview: string | null;
  energyUnit: EnergyUnit;
}

const BodyScanDialog = ({
  onClose,
  categories,
  selectedDate,
}: BodyScanDialogProps) => {
  const { t, i18n } = useTranslation();
  const preferences = usePreferences();
  const { timezone, weightUnit, formatDate } = preferences;
  const scan = useScanBodyComposition();
  const save = useImportBodyComposition();
  const fileInput = useRef<HTMLInputElement>(null);
  // Each picked file gets a number; a scan that finishes after a newer pick or
  // a reset is ignored.
  const selection = useRef(0);
  // A save that finishes after the dialog was dismissed closes nothing.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const picks = selection;
    return () => {
      mounted.current = false;
      // A file still being read is never sent once the dialog is gone.
      picks.current += 1;
    };
  }, []);

  const [review, setReview] = useState<Review | null>(null);
  // What BMR was typed in, so a preference change cannot reread the number.
  const energyUnit = review?.energyUnit ?? preferences.energyUnit;
  const [fileError, setFileError] = useState<string | null>(null);
  const [date, setDate] = useState(selectedDate);
  const [dateConfirmed, setDateConfirmed] = useState(true);
  const [massUnit, setMassUnit] = useState<BodyScanMassUnit>('kg');
  const [edits, setEdits] = useState<Partial<Record<BodyScanField, string>>>(
    {}
  );
  const [choices, setChoices] = useState<
    Partial<Record<BodyScanField, boolean>>
  >({});
  const [destinations, setDestinations] = useState<
    Partial<Record<BodyScanField, BodyScanDestination>>
  >({});
  const [replaceChoices, setReplaceChoices] = useState<
    Partial<Record<BodyScanField, boolean>>
  >({});
  const [zoomed, setZoomed] = useState(false);

  const dayDate = isDayString(date) ? date : selectedDate;
  const checkIn = useCheckInMeasurementsForDate(dayDate);
  const custom = useExistingCustomMeasurements(dayDate);
  const dayLoading = checkIn.isPending || custom.isPending;
  // Without the day's values a saved one could not be shown before replacing it.
  const dayFailed = checkIn.isError || custom.isError;

  const activeCategories = categories.filter((c) => !c.is_archived);
  const rows: BodyScanRow[] = review
    ? planBodyScanImport({
        values: review.response.scan.values,
        massUnit,
        edits,
        choices,
        replaceChoices,
        categories: activeCategories,
        destinations,
        energyUnit,
        dayValues: bodyScanDayValues(
          checkIn.data ?? null,
          custom.data ?? [],
          activeCategories,
          destinations
        ),
      })
    : [];
  const chosen = rows.filter((row) => row.included);
  const toggle = (row: BodyScanRow, on: boolean) => {
    const set = row.existing === null ? setChoices : setReplaceChoices;
    set((prev) => ({ ...prev, [row.field]: on }));
  };
  // Never ticks a replacement: that stays a choice made on its own row.
  const selectAll = (on: boolean) => {
    setChoices(Object.fromEntries(rows.map((row) => [row.field, on])));
    if (!on) setReplaceChoices({});
  };
  const resetSelection = () => {
    setChoices({});
    setReplaceChoices({});
  };
  const badDate = !isDayString(date);
  const future = !badDate && date > todayInZone(timezone);

  const reset = () => {
    selection.current += 1;
    setReview(null);
    setFileError(null);
    setEdits({});
    setChoices({});
    setReplaceChoices({});
    setDestinations({});
    setZoomed(false);
    scan.reset();
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const id = ++selection.current;
    const stale = () => id !== selection.current;
    setFileError(null);
    const mimeType = documentMimeType(file);
    const isPhoto = mimeType.startsWith('image/');
    if (
      file.size > (isPhoto ? DOCUMENT_MAX_PHOTO_BYTES : DOCUMENT_MAX_FILE_BYTES)
    ) {
      setFileError(
        isPhoto
          ? t(
              'checkIn.bodyScan.photoTooLarge',
              'That photo is too large to read (limit 6 MB). Try a smaller photo or a screenshot.'
            )
          : t(
              'checkIn.bodyScan.fileTooLarge',
              'That file is too large to read (limit 14 MB).'
            )
      );
      return;
    }
    try {
      const document = await readFileAsBase64(file);
      if (stale()) return;
      const response = await scan.mutateAsync({ document, mimeType });
      if (stale()) return;
      const page = response.page_image;
      setReview({
        response,
        energyUnit: preferences.energyUnit,
        preview: isPhoto
          ? `data:${mimeType};base64,${document}`
          : page
            ? `data:${page.mime_type};base64,${page.data}`
            : null,
      });
      setDate(response.scan.test_date ?? selectedDate);
      setDateConfirmed(response.scan.alternative_date === null);
      setMassUnit(
        response.scan.mass_unit ?? (weightUnit === 'kg' ? 'kg' : 'lb')
      );
    } catch (error) {
      if (stale()) return;
      const detail = error instanceof Error ? error.message : '';
      const message = t(
        'checkIn.bodyScan.scanFailed',
        'Could not read that sheet.'
      );
      setFileError(detail ? `${message} ${detail}` : message);
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const onSave = async () => {
    try {
      const result = await save.mutateAsync(bodyScanImportBody(chosen, date));
      toast({
        title: t('checkIn.bodyScan.saved', 'Added to {{date}}', {
          date: formatDate(date),
        }),
        description:
          result.kept.length > 0
            ? t('checkIn.bodyScan.keptNote', {
                count: result.kept.length,
                defaultValue_one:
                  '{{count}} value already logged that day was kept.',
                defaultValue_other:
                  '{{count}} values already logged that day were kept.',
              })
            : undefined,
      });
      if (mounted.current) onClose();
    } catch {
      // The mutation's toast reports it; the review stays for another try.
    }
  };

  const names: Record<BodyScanField, string> = {
    weight: t('checkIn.weight', 'Weight'),
    body_fat_percentage: t('checkIn.bodyScan.bodyFat', 'Body fat'),
    body_fat_mass: t('checkIn.bodyScan.bodyFatMass', 'Body fat mass'),
    skeletal_muscle_mass: t(
      'checkIn.bodyScan.skeletalMuscleMass',
      'Skeletal muscle mass'
    ),
    total_body_water: t('checkIn.bodyScan.totalBodyWater', 'Total body water'),
    visceral_fat_level: t(
      'checkIn.bodyScan.visceralFatLevel',
      'Visceral fat level'
    ),
    visceral_fat_area: t(
      'checkIn.bodyScan.visceralFatArea',
      'Visceral fat area'
    ),
    bmr: t('checkIn.bodyScan.bmr', 'BMR'),
    lean_body_mass: t('checkIn.bodyScan.leanBodyMass', 'Lean body mass'),
    dry_lean_mass: t('checkIn.bodyScan.dryLeanMass', 'Dry lean mass'),
    intracellular_water: t(
      'checkIn.bodyScan.intracellularWater',
      'Intracellular water'
    ),
    extracellular_water: t(
      'checkIn.bodyScan.extracellularWater',
      'Extracellular water'
    ),
    ecw_tbw_ratio: t('checkIn.bodyScan.ecwTbwRatio', 'ECW/TBW ratio'),
    smi: t('checkIn.bodyScan.smi', 'Skeletal muscle index (SMI)'),
  };

  const unitOf = (field: BodyScanField) => {
    if (isBodyScanMass(field)) return massUnit;
    if (field === 'body_fat_percentage') return '%';
    if (field === 'bmr') return energyUnit;
    if (field === 'smi') return 'kg/m²';
    return field === 'visceral_fat_area' ? 'cm²' : '';
  };

  const blockedText = (row: BodyScanRow) => {
    if (row.blocked === 'same_destination') {
      return t(
        'checkIn.bodyScan.sameDestination',
        'Another value already goes to "{{name}}". Choose a different one.',
        { name: row.destination?.name ?? '' }
      );
    }
    if (row.blocked === 'category_unit') {
      return t(
        'checkIn.bodyScan.categoryUnit',
        'Your "{{name}}" measurement cannot take this value. Choose a different one.',
        { name: row.destination?.name ?? '' }
      );
    }
    if (row.blocked === 'out_of_range') {
      return t(
        'checkIn.bodyScan.outOfRange',
        'This number is outside the possible range. Check it and the unit.'
      );
    }
    return t('checkIn.bodyScan.notANumber', 'Enter a number to save this.');
  };

  const warningText = (row: BodyScanRow) => {
    if (row.warning === 'above_weight') {
      return t(
        'checkIn.bodyScan.aboveWeight',
        'This is not less than the weight. Check this number.'
      );
    }
    const weight = rows.find((r) => r.field === 'weight')?.stored ?? null;
    const percent = bodyFatFromMasses(row.stored, weight);
    const printed = rows.find((r) => r.field === 'body_fat_percentage')?.text;
    return t(
      'checkIn.bodyScan.fatMismatch',
      '{{value}} {{unit}} is {{percent}}% of your weight, but the sheet says {{printed}}%. Check this number.',
      {
        value: row.text,
        unit: massUnit,
        percent:
          percent?.toLocaleString(i18n.language, {
            maximumFractionDigits: 1,
          }) ?? '',
        printed,
      }
    );
  };

  const { alternative_date: otherDate, test_date: testDate } =
    review?.response.scan ?? {};

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {review
              ? t('checkIn.bodyScan.reviewTitle', 'Check the values')
              : t('checkIn.bodyScan.cta', 'Scan result sheet')}
          </DialogTitle>
          <DialogDescription>
            {review
              ? t(
                  'checkIn.bodyScan.reviewHint',
                  'Compare them with your sheet. Nothing is saved until you choose Save.'
                )
              : t(
                  'checkIn.bodyScan.intro',
                  'Choose an InBody, Tanita or similar result sheet, as a PDF, photo or screenshot. The sheet is sent to your AI provider, including any name, age or ID printed on it. Sparky does not keep the file.'
                )}
          </DialogDescription>
        </DialogHeader>

        {!review && (
          <div className="space-y-3">
            <input
              ref={fileInput}
              type="file"
              accept={DOCUMENT_ACCEPT}
              className="hidden"
              data-testid="body-scan-file"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
            <Button
              onClick={() => fileInput.current?.click()}
              disabled={scan.isPending}
            >
              {scan.isPending
                ? t('checkIn.bodyScan.reading', 'Reading your result sheet...')
                : t('checkIn.bodyScan.chooseFile', 'Choose a PDF or photo')}
            </Button>
            {fileError && (
              <div role="alert" className="space-y-1 text-sm">
                <p className="text-destructive">{fileError}</p>
                {/No AI service|API key|custom URL/i.test(fileError) && (
                  <Link className="underline" to="/settings?section=ai-service">
                    {t('checkIn.bodyScan.aiSettings', 'Open AI settings')}
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {review && (
          <div
            className={
              review.preview ? 'grid gap-4 md:grid-cols-2' : 'grid gap-4'
            }
          >
            {review.preview && (
              <div className="max-h-[60vh] overflow-auto rounded-md border">
                <button
                  type="button"
                  className={zoomed ? 'block w-[200%]' : 'block w-full'}
                  onClick={() => setZoomed((value) => !value)}
                  aria-label={t('checkIn.bodyScan.zoom', 'Zoom the sheet')}
                >
                  <img
                    src={review.preview}
                    alt={t('checkIn.bodyScan.sheetAlt', 'Your result sheet')}
                    className="w-full"
                  />
                </button>
              </div>
            )}
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="body-scan-date">
                    {t('checkIn.bodyScan.date', 'Date of test')}
                  </Label>
                  <Input
                    id="body-scan-date"
                    type="date"
                    value={date}
                    onChange={(e) => {
                      setDate(e.target.value);
                      setDateConfirmed(true);
                      // A replace chosen for one day is not one for another.
                      setReplaceChoices({});
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <Label>{t('checkIn.bodyScan.sheetUnit', 'Sheet unit')}</Label>
                  <div className="flex gap-2">
                    {(['kg', 'lb'] as const).map((unit) => (
                      <Button
                        key={unit}
                        type="button"
                        size="sm"
                        variant={massUnit === unit ? 'default' : 'outline'}
                        aria-pressed={massUnit === unit}
                        onClick={() => setMassUnit(unit)}
                      >
                        {unit}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
              {!testDate && (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'checkIn.bodyScan.noDate',
                    'No date was found on the sheet. Check the date above.'
                  )}
                </p>
              )}
              {testDate && otherDate && !dateConfirmed && (
                <div role="alert" className="space-y-1 text-sm text-amber-600">
                  <p>
                    {t(
                      'checkIn.bodyScan.ambiguousDate',
                      'The date on the sheet can be read two ways. Which one is it?'
                    )}
                  </p>
                  <div className="flex gap-2">
                    {[testDate, otherDate].map((day) => (
                      <Button
                        key={day}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDate(day);
                          setDateConfirmed(true);
                          setReplaceChoices({});
                        }}
                      >
                        {formatDate(day)}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {(badDate || future) && (
                <p role="alert" className="text-xs text-destructive">
                  {badDate
                    ? t(
                        'checkIn.bodyScan.dateInvalid',
                        'Enter the date of the test.'
                      )
                    : t(
                        'checkIn.bodyScan.dateFuture',
                        'The test date cannot be in the future.'
                      )}
                </p>
              )}

              <div className="flex justify-end gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => selectAll(true)}
                >
                  {t('checkIn.bodyScan.selectAll', 'Select all')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => selectAll(false)}
                >
                  {t('checkIn.bodyScan.selectNone', 'Select none')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => resetSelection()}
                >
                  {t('checkIn.bodyScan.resetSelection', 'Reset')}
                </Button>
              </div>
              {dayFailed && (
                <div role="alert" className="space-y-1 text-sm">
                  <p className="text-destructive">
                    {t(
                      'checkIn.bodyScan.dayFailed',
                      'Could not check what that day already has.'
                    )}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void checkIn.refetch();
                      void custom.refetch();
                    }}
                  >
                    {t('common.retry', 'Retry')}
                  </Button>
                </div>
              )}
              <ul className="divide-y rounded-md border">
                {rows.map((row) => (
                  <li key={row.field} className="p-3">
                    <div className="flex items-center gap-3">
                      <Checkbox
                        checked={row.included}
                        disabled={row.blocked !== null || row.alreadySaved}
                        onCheckedChange={(on) => toggle(row, on === true)}
                        aria-label={t(
                          'checkIn.bodyScan.include',
                          'Include {{name}}',
                          { name: names[row.field] }
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">{names[row.field]}</div>
                        {row.target.kind === 'check_in' ? (
                          <div className="text-xs text-muted-foreground">
                            {t('checkIn.bodyScan.fills', 'Fills {{name}}', {
                              name: names[row.field],
                            })}
                          </div>
                        ) : (
                          <BodyScanDestinationPicker
                            row={row}
                            fieldName={names[row.field]}
                            categories={activeCategories}
                            onPick={(next) => {
                              setDestinations((prev) => ({
                                ...prev,
                                [row.field]: next,
                              }));
                              // A replace chosen for one measurement is not
                              // one for another.
                              setReplaceChoices((prev) => {
                                const rest = { ...prev };
                                delete rest[row.field];
                                return rest;
                              });
                            }}
                          />
                        )}
                      </div>
                      <Input
                        className="w-24"
                        inputMode="decimal"
                        value={row.text}
                        aria-label={t(
                          'checkIn.bodyScan.valueFor',
                          'Value for {{name}}',
                          { name: names[row.field] }
                        )}
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [row.field]: e.target.value,
                          }))
                        }
                      />
                      <span className="w-10 text-sm text-muted-foreground">
                        {unitOf(row.field)}
                      </span>
                    </div>
                    {row.blocked && (
                      <p className="mt-1 text-xs text-destructive">
                        {blockedText(row)}
                      </p>
                    )}
                    {row.warning && !row.blocked && (
                      <p className="mt-1 text-xs text-amber-600">
                        {warningText(row)}
                      </p>
                    )}
                    {row.existing !== null && !row.blocked && (
                      <p className="mt-1 text-xs text-amber-600">
                        {t(
                          'checkIn.bodyScan.existing',
                          'You already logged {{value}} {{unit}} this day. Turn on to replace it.',
                          {
                            value: row.existing.toLocaleString(i18n.language, {
                              maximumFractionDigits: 3,
                            }),
                            unit: unitOf(row.field),
                          }
                        )}
                      </p>
                    )}
                    {row.alreadySaved && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t(
                          'checkIn.bodyScan.alreadySaved',
                          'Already logged this day.'
                        )}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                {t(
                  'checkIn.bodyScan.segmental',
                  'Segmental results are not imported.'
                )}
              </p>
            </div>
          </div>
        )}

        {review && (
          <DialogFooter>
            <Button variant="outline" onClick={reset} disabled={save.isPending}>
              {t('checkIn.bodyScan.chooseAnother', 'Choose a different sheet')}
            </Button>
            <Button
              onClick={() => void onSave()}
              disabled={
                chosen.length === 0 ||
                dayLoading ||
                dayFailed ||
                badDate ||
                future ||
                !dateConfirmed ||
                save.isPending
              }
            >
              {t('checkIn.bodyScan.saveCount', {
                count: chosen.length,
                defaultValue_one: 'Save {{count}} measurement',
                defaultValue_other: 'Save {{count}} measurements',
              })}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default BodyScanDialog;
