import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  sameLabUnit,
  labImportEditFromForm,
  labImportMarkerSource,
  labImportSearchStart,
  labImportUnitTooLong,
  previewLabImportRow,
  type LabImportEdit,
  type LabImportMarkerChoice,
  type LabImportRow,
  type LabMarker,
  type LabMarkerAliasLookup,
  type LabMarkerLabels,
  type LabSex,
} from '@workspace/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { exactLabValue, formatLabRange, labNumber } from './labFormat';
import LabMarkerSearch from './LabMarkerSearch';

/** Says where an imported result is saved: a built-in marker, one of the user's own, or a new one. */
export const LabMarkerSourceBadge = ({
  target,
}: {
  target: LabImportRow['target'];
}) => {
  const { t } = useTranslation();
  const source = labImportMarkerSource(target);
  return (
    <Badge
      variant={source === 'new' ? 'outline' : 'secondary'}
      className="px-1.5 py-0 text-[10px] font-semibold uppercase"
    >
      {source === 'builtin'
        ? t('labs.import.builtInMarker', 'Built-in')
        : source === 'own'
          ? t('labs.import.ownMarker', 'Your marker')
          : t('labs.import.newMarker', 'New marker')}
    </Badge>
  );
};

const boundText = (bound: number | null) =>
  bound === null ? '' : labNumber(bound);

interface LabImportRowEditorProps {
  row: LabImportRow;
  edit: LabImportEdit;
  value: string;
  markers: LabMarker[];
  labels: LabMarkerLabels;
  sex: LabSex | null;
  /** The merged and renamed names the review itself was planned with. */
  aliases: readonly LabMarkerAliasLookup[];
  onApply: (edit: LabImportEdit, value: string) => void;
  onCancel: () => void;
}

/**
 * Corrects one result read from a lab report: the marker it goes to, the
 * value, the unit and the reference range. Nothing is saved here; Apply hands
 * the corrections back to the review.
 */
const LabImportRowEditor = ({
  row,
  edit,
  value: initialValue,
  markers,
  labels,
  sex,
  aliases,
  onApply,
  onCancel,
}: LabImportRowEditorProps) => {
  const { t } = useTranslation();
  const [marker, setMarker] = useState<LabImportMarkerChoice | undefined>(
    edit.marker
  );
  const [picking, setPicking] = useState(false);
  const [value, setValue] = useState(initialValue);
  // Undefined until the person types in the field: until then the unit and
  // range follow the marker, so a range filled in for one unit is not kept
  // under another.
  const [unit, setUnit] = useState<string | undefined>();
  const [draftRange, setDraftRange] = useState<{
    unit: string;
    low: string;
    high: string;
  }>();
  const markerKey = marker
    ? marker.kind === 'builtin'
      ? marker.key
      : null
    : row.target.kind === 'builtin'
      ? row.target.preset.key
      : null;
  // Keep the typed bounds while the user is midway through typing another
  // spelling. Only show and apply them in their own unit.
  const range =
    draftRange &&
    (!draftRange.unit.trim() ||
      sameLabUnit(draftRange.unit, unit ?? row.unit, markerKey))
      ? draftRange
      : undefined;
  const previous = edit.range ? { ...edit, unit: row.unit } : edit;
  const next = labImportEditFromForm(
    previous,
    { marker, unit, range },
    markerKey
  );
  // While the typed range is not valid, the rest still shows what it brings.
  const preview = previewLabImportRow(
    row,
    markers,
    labels,
    sex,
    next ??
      labImportEditFromForm(previous, { marker, unit }, markerKey) ??
      edit,
    aliases
  );
  const shownRange = range ?? {
    low: boundText(preview.range.low),
    high: boundText(preview.range.high),
  };
  const valueOk = exactLabValue(value, row.result.value) !== null;
  const unitTooLong = labImportUnitTooLong(preview.unit);
  const printed = [
    row.result.name,
    [labNumber(row.result.value), row.result.unit ?? ''].join(' ').trim(),
    formatLabRange(row.result.ref_low, row.result.ref_high, ''),
  ]
    .filter(Boolean)
    .join(' · ');
  const id = `import-row-${row.key}`;

  return (
    <div className="w-full space-y-3 rounded-md bg-muted/40 p-3">
      <p className="text-xs text-muted-foreground">
        {t('labs.import.readAs', 'On the report: {{text}}', {
          text: printed,
        })}
      </p>
      <div className="space-y-1">
        <Label>{t('labs.import.marker', 'Marker')}</Label>
        {picking ? (
          <LabMarkerSearch
            markers={markers}
            labels={labels}
            initialQuery={labImportSearchStart(
              row.result.name,
              markers,
              labels
            )}
            onChoose={(choice) => {
              setMarker(
                choice.kind === 'builtin'
                  ? { kind: 'builtin', key: choice.key }
                  : { kind: 'custom', name: choice.name }
              );
              setPicking(false);
            }}
          />
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{preview.title}</span>
              <LabMarkerSourceBadge target={preview.target} />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setPicking(true)}
            >
              {t('labs.changeMarker', 'Change')}
            </Button>
          </div>
        )}
        {preview.blocked === 'name_too_long' && (
          <p className="text-xs text-destructive">
            {t(
              'labs.import.blocked.nameTooLong',
              'This name is too long for a marker. Pick a marker, or search for a shorter name and add it.'
            )}
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor={`${id}-value`}>{t('labs.value', 'Result')}</Label>
          <Input
            id={`${id}-value`}
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-unit`}>{t('labs.unit', 'Unit')}</Label>
          <Input
            id={`${id}-unit`}
            value={unit ?? preview.unit}
            onChange={(e) => setUnit(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-low`}>{t('labs.rangeLow', 'Low')}</Label>
          <Input
            id={`${id}-low`}
            inputMode="decimal"
            value={shownRange.low}
            onChange={(e) =>
              setDraftRange({
                ...shownRange,
                unit: preview.unit,
                low: e.target.value,
              })
            }
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-high`}>{t('labs.rangeHigh', 'High')}</Label>
          <Input
            id={`${id}-high`}
            inputMode="decimal"
            value={shownRange.high}
            onChange={(e) =>
              setDraftRange({
                ...shownRange,
                unit: preview.unit,
                high: e.target.value,
              })
            }
          />
        </div>
      </div>
      {!valueOk && (
        <p role="alert" className="text-xs text-destructive">
          {t('labs.import.valueInvalid', 'Enter the result as a number.')}
        </p>
      )}
      {next === null && (
        <p role="alert" className="text-xs text-destructive">
          {t(
            'labs.rangeInvalid',
            'Enter numbers, with the low value not above the high value.'
          )}
        </p>
      )}
      {unitTooLong && (
        <p role="alert" className="text-xs text-destructive">
          {t(
            'labs.import.blocked.unitTooLong',
            'This unit is too long. Shorten it to 40 characters or fewer.'
          )}
        </p>
      )}
      {preview.warning === 'unit_differs' && (
        <p className="text-xs text-amber-600">
          {t(
            'labs.import.warning.unit',
            'Your earlier results use {{earlierUnit}}, but this report uses {{reportUnit}}. Units are not converted.',
            { earlierUnit: preview.earlierUnit, reportUnit: preview.unit }
          )}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={next === null || !valueOk || unitTooLong}
          onClick={() => next && onApply(next, value)}
        >
          {t('common.apply', 'Apply')}
        </Button>
      </div>
    </div>
  );
};

export default LabImportRowEditor;
