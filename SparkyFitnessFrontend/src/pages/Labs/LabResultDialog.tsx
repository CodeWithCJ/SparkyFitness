import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LAB_MARKER_PRESETS,
  labRangeForUnit,
  resolveLabMarkerAlias,
  labMarkerAliasLookups,
  labPrefillUnitKey,
  labPresetDefaults,
  isDayString,
  todayInZone,
  type CreateLabResultBody,
  type LabMarker,
  type LabMarkerLabels,
  type LabResultResponse,
  type LabSex,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useLabMarkerAliases,
  useLabMarkerNames,
  isLabConflict,
  useSaveLabResult,
} from '@/hooks/Labs/useLabResults';
import { exactLabValue, exactRangeBound, labNumber } from './labFormat';
import LabMarkerSearch, { type LabMarkerSearchChoice } from './LabMarkerSearch';
import { LabUnitNotice } from './LabUnitNotice';
import { LabFastingControl } from './LabFastingControl';

interface LabResultDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** All markers, to pick from and to prefill a unit and range. */
  markers: LabMarker[];
  labels: LabMarkerLabels;
  sex: LabSex | null;
  /** The marker to add a result to, when it is already known. */
  marker?: LabMarker | null;
  /** A saved result to edit; its marker cannot change. */
  result?: LabResultResponse | null;
}

type Picked = LabMarkerSearchChoice;

const text = (value: number | null | undefined) =>
  value == null ? '' : labNumber(value);

const LabResultDialog = ({
  open,
  onOpenChange,
  markers,
  labels,
  sex,
  marker,
  result,
}: LabResultDialogProps) => {
  const { t } = useTranslation();
  const { timezone } = usePreferences();
  const saveResult = useSaveLabResult();
  const aliases = useLabMarkerAliases();
  const names = useLabMarkerNames();

  // The unit and range a new result starts from: the marker's latest result,
  // else the preset's (the profile's sex picks the range), else the marker's.
  const seedSource = (
    next: Picked
  ): { unit: string; low: number | null; high: number | null } => {
    const existing = markers.find((m) =>
      next.kind === 'builtin'
        ? m.markerKey === next.key
        : next.kind === 'custom' && m.markerId === next.id
    );
    const preset =
      next.kind === 'builtin'
        ? LAB_MARKER_PRESETS.find((p) => p.key === next.key)
        : undefined;
    const latest = existing?.latest ?? null;
    let source: { unit: string; low: number | null; high: number | null } = {
      unit: '',
      low: null,
      high: null,
    };
    if (latest) {
      source = {
        unit: latest.unit,
        low: latest.ref_range_low,
        high: latest.ref_range_high,
      };
    } else if (preset) {
      const defaults = labPresetDefaults(preset, sex);
      source = {
        unit: defaults.unit,
        low: defaults.ref_range_low,
        high: defaults.ref_range_high,
      };
    } else if (existing) {
      source = {
        unit: existing.unit,
        low: existing.ref_range_low,
        high: existing.ref_range_high,
      };
    }
    return source.unit.trim() ? source : { unit: '', low: null, high: null };
  };

  const initialPick = (): Picked | null => {
    if (result) {
      const found = markers.find(
        (m) =>
          (result.marker_key && m.markerKey === result.marker_key) ||
          (result.custom_marker_id && m.markerId === result.custom_marker_id)
      );
      return found
        ? found.markerKey
          ? { kind: 'builtin', key: found.markerKey, name: found.name }
          : { kind: 'custom', id: found.markerId as string, name: found.name }
        : null;
    }
    if (!marker) return null;
    return marker.markerKey
      ? { kind: 'builtin', key: marker.markerKey, name: marker.name }
      : { kind: 'custom', id: marker.markerId as string, name: marker.name };
  };

  // A new result for a marker the dialog opens on starts from the same unit and
  // range as one picked in it.
  const [initial] = useState(() => {
    const pick = initialPick();
    return { pick, seed: !result && pick ? seedSource(pick) : null };
  });
  const [picked, setPicked] = useState<Picked | null>(initial.pick);
  // Older servers return the result source but omit the parent origin.
  const sharedCollection =
    !!result?.report_id && (result.report_origin ?? result.source) === 'manual';
  const [date, setDate] = useState(result?.entry_date ?? todayInZone(timezone));
  const [value, setValue] = useState(text(result?.value_numeric));
  const [unit, setUnit] = useState(result?.unit ?? initial.seed?.unit ?? '');
  // An unknown unit can be filled in without losing the report's bounds.
  // Changing a known unit hides incompatible bounds before submission.
  const [bounds, setBounds] = useState(() => ({
    unit,
    low: text(result ? result.ref_range_low : initial.seed?.low),
    high: text(result ? result.ref_range_high : initial.seed?.high),
  }));
  const markerKey = picked?.kind === 'builtin' ? picked.key : null;
  // A new result can be redirected by a merge. A preset interval is
  // portable only if both the source and destination accept the unit change.
  const alias =
    result || !picked || picked.kind === 'custom'
      ? null
      : resolveLabMarkerAlias(
          labMarkerAliasLookups(aliases.data ?? [], names.data ?? []),
          picked.kind === 'new' ? picked.name : null,
          markerKey
        );
  const destinationKey = alias ? alias.marker_key : markerKey;
  // While a merge is unresolved, still warn using the known marker history,
  // but only carry bounds across universally equivalent spellings.
  const rangeKey =
    !result && picked?.kind === 'builtin' && !aliases.isSuccess
      ? null
      : destinationKey;
  const {
    low,
    high,
    unit: boundsUnit,
  } = labRangeForUnit(bounds, unit, labPrefillUnitKey(markerKey, rangeKey));
  const [labName, setLabName] = useState(result?.lab_name ?? '');
  const [notes, setNotes] = useState(result?.notes ?? '');
  const [fasting, setFasting] = useState<boolean | null>(
    result?.fasting ?? null
  );
  const [error, setError] = useState<string | null>(null);
  // The numbers the fields were filled in with, so a field left untouched is
  // saved as that exact number rather than re-read from its formatted text.
  const [origin, setOrigin] = useState<{
    value: number | null;
    low: number | null;
    high: number | null;
  }>({
    value: result?.value_numeric ?? null,
    low: result ? result.ref_range_low : (initial.seed?.low ?? null),
    high: result ? result.ref_range_high : (initial.seed?.high ?? null),
  });

  const choose = (next: Picked) => {
    setPicked(next);
    const source = seedSource(next);
    const seed = {
      unit: source.unit,
      low: text(source.low),
      high: text(source.high),
    };
    setOrigin((prev) => ({ ...prev, low: source.low, high: source.high }));
    setUnit(seed.unit);
    setBounds(seed);
  };

  const submit = async () => {
    setError(null);
    const numeric = exactLabValue(value, origin.value);
    const lowBound = exactRangeBound(low, origin.low);
    const highBound = exactRangeBound(high, origin.high);
    // A result saved as text only (such as "Negative") has no number to show;
    // its other fields can still be edited, and the text is left as it is.
    const textOnly =
      result != null &&
      result.value_numeric === null &&
      result.value_text != null &&
      value.trim() === '';
    if ((numeric === null && !textOnly) || (!picked && !result)) {
      setError(t('labs.valueInvalid', 'Enter a marker and a numeric result.'));
      return;
    }
    if (
      !lowBound.ok ||
      !highBound.ok ||
      (lowBound.value !== null &&
        highBound.value !== null &&
        lowBound.value > highBound.value)
    ) {
      setError(
        t(
          'labs.rangeInvalid',
          'Enter numbers, with the low value not above the high value.'
        )
      );
      return;
    }
    if (!isDayString(date)) {
      setError(t('labs.dateInvalid', 'Enter the date of the test.'));
      return;
    }
    if (
      (!result?.report_id || date !== result.entry_date) &&
      date > todayInZone(timezone)
    ) {
      setError(t('labs.dateFuture', 'The test date cannot be in the future.'));
      return;
    }

    const common = {
      entry_date: date,
      // Left out for a text-only result, so its text is kept.
      ...(textOnly ? {} : { value_numeric: numeric }),
      // A qualifier belongs to the original number. Keep it for an
      // unchanged value, including when a numeric edit was undone.
      ...(numeric !== null &&
      result?.value_text != null &&
      numeric !== result.value_numeric
        ? { value_text: null }
        : {}),
      unit: unit.trim(),
      ref_range_low: lowBound.value,
      ref_range_high: highBound.value,
      lab_name: labName.trim() || null,
      notes: notes.trim() || null,
      fasting,
    };

    try {
      if (result) {
        // Submit only actual collection corrections on imported rows.
        const { entry_date, lab_name, ...measurement } = common;
        await saveResult.mutateAsync({
          id: result.id,
          body: result.report_id
            ? {
                ...measurement,
                ...(!sharedCollection && entry_date !== result.entry_date
                  ? { entry_date }
                  : {}),
                ...(!sharedCollection && labName !== (result.lab_name ?? '')
                  ? { lab_name }
                  : {}),
                ...(result.report_revision !== undefined
                  ? { report_revision: result.report_revision }
                  : {}),
              }
            : common,
        });
      } else if (picked) {
        let body: CreateLabResultBody;
        if (picked.kind === 'builtin') {
          body = {
            ...common,
            marker_key: picked.key,
            source: 'manual',
          } as CreateLabResultBody;
        } else if (picked.kind === 'custom') {
          body = {
            ...common,
            custom_marker_id: picked.id,
            source: 'manual',
          } as CreateLabResultBody;
        } else {
          // A new marker is created with the result in one server write, so a
          // failed save leaves no empty marker and a retry simply sends it again.
          body = {
            ...common,
            custom_marker_name: picked.name,
            source: 'manual',
          } as CreateLabResultBody;
        }
        await saveResult.mutateAsync({ body });
      }
      onOpenChange(false);
    } catch {
      // The mutation's toast reports it; keep the form open for another try.
    }
  };

  const stale =
    result?.report_revision !== undefined && isLabConflict(saveResult.error);
  const busy = saveResult.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {result ? picked?.name : t('labs.add', 'Add lab result')}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {!result && !picked && (
            <LabMarkerSearch
              markers={markers}
              labels={labels}
              onChoose={choose}
            />
          )}

          {(picked || result) && (
            <>
              {!result && picked && (
                <div className="flex items-center justify-between">
                  <span className="font-medium">{picked.name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setPicked(null)}
                  >
                    {t('labs.changeMarker', 'Change')}
                  </Button>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="lab-date">
                    {t('labs.date', 'Date of test')}
                  </Label>
                  <Input
                    id="lab-date"
                    readOnly={sharedCollection}
                    aria-describedby={
                      sharedCollection ? 'lab-shared-collection' : undefined
                    }
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="lab-value">{t('labs.value', 'Result')}</Label>
                  <Input
                    id="lab-value"
                    inputMode="decimal"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="lab-unit">{t('labs.unit', 'Unit')}</Label>
                  <Input
                    id="lab-unit"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    onBlur={() => {
                      if (
                        !bounds.unit.trim() &&
                        unit.trim() &&
                        (bounds.low || bounds.high)
                      )
                        setBounds({ ...bounds, unit: unit.trim() });
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="lab-lab">{t('labs.labName', 'Lab')}</Label>
                  <Input
                    id="lab-lab"
                    readOnly={sharedCollection}
                    aria-describedby={
                      sharedCollection ? 'lab-shared-collection' : undefined
                    }
                    value={labName}
                    onChange={(e) => setLabName(e.target.value)}
                  />
                </div>
              </div>
              {sharedCollection && (
                <p
                  id="lab-shared-collection"
                  className="text-sm text-muted-foreground"
                >
                  {t(
                    'labs.sharedCollection',
                    'The date and lab are shared by all measurements in this manual report. You can’t change them here.'
                  )}
                </p>
              )}
              <LabUnitNotice
                marker={picked}
                markers={markers}
                destinationKey={destinationKey}
                comparisonKey={rangeKey}
                customId={
                  alias?.custom_marker_id ??
                  (picked?.kind === 'custom' ? picked.id : null)
                }
                saved={result}
                unit={unit}
              />
              <div className="space-y-1">
                <Label>
                  {t('labs.rangeOptional', 'Reference range (optional)')}
                </Label>
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    aria-label={t('labs.rangeLow', 'Low')}
                    placeholder={t('labs.rangeLow', 'Low')}
                    inputMode="decimal"
                    value={low}
                    onChange={(e) =>
                      setBounds({ unit: boundsUnit, low: e.target.value, high })
                    }
                  />
                  <Input
                    aria-label={t('labs.rangeHigh', 'High')}
                    placeholder={t('labs.rangeHigh', 'High')}
                    inputMode="decimal"
                    value={high}
                    onChange={(e) =>
                      setBounds({ unit: boundsUnit, low, high: e.target.value })
                    }
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'labs.rangeFromReport',
                    'Use the range printed on your report. It is saved with this result.'
                  )}
                </p>
              </div>
              <LabFastingControl
                id="lab-fasting"
                value={fasting}
                onChange={setFasting}
              />
              <Textarea
                aria-label={t('labs.notes', 'Notes')}
                placeholder={t(
                  'labs.notesPlaceholder',
                  'Add a note (optional)'
                )}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </>
          )}
          {(error || stale) && (
            <p role="alert" className="text-sm text-destructive">
              {stale
                ? t(
                    'labs.reportChanged',
                    'This report changed. Close and reopen the result to review the latest values.'
                  )
                : error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            onClick={submit}
            disabled={busy || stale || (!picked && !result)}
          >
            {busy ? t('common.saving', 'Saving...') : t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LabResultDialog;
