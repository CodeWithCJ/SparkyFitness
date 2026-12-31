import { useTranslation } from 'react-i18next';
import {
  sameLabUnit,
  labComparisonUnit,
  type LabMarker,
  type LabResultResponse,
} from '@workspace/shared';
import type { LabMarkerSearchChoice } from './LabMarkerSearch';

export function LabUnitNotice({
  marker,
  markers,
  destinationKey,
  comparisonKey = destinationKey,
  customId,
  saved,
  unit,
}: {
  marker: LabMarkerSearchChoice | null;
  markers: LabMarker[];
  destinationKey: string | null | undefined;
  comparisonKey?: string | null;
  customId: string | null;
  saved?: LabResultResponse | null;
  unit: string;
}) {
  const { t } = useTranslation();
  if (!marker) return null;
  const latest = markers.find((m) =>
    destinationKey
      ? m.markerKey === destinationKey
      : customId
        ? m.markerId === customId
        : !!m.markerId &&
          m.name.toLowerCase() === marker.name.trim().toLowerCase()
  )?.latest;
  // Opening an older report should not flag an unchanged historical unit.
  if (saved && sameLabUnit(saved.unit, unit, comparisonKey)) return null;
  const previous = saved?.unit.trim() || labComparisonUnit(latest);
  if (!previous || sameLabUnit(previous, unit, comparisonKey)) return null;
  return (
    <p
      role="status"
      className="text-sm break-words text-amber-800 dark:text-amber-300"
    >
      {unit.trim()
        ? t(
            'labs.unitChanged',
            'Previous unit: {{previous}}. Check the new unit ({{unit}}). Sparky will keep the value as entered.',
            { previous, unit: unit.trim() }
          )
        : t(
            'labs.unitMissing',
            'Previous unit: {{previous}}. Without a unit, this result will only appear in history.',
            { previous }
          )}
    </p>
  );
}
