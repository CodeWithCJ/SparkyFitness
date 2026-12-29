import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil } from 'lucide-react';
import {
  LAB_MARKER_PRESETS,
  labPresetName,
  labResultMarkerId,
  labResultsByDate,
  type LabMarker,
  type LabMarkerLabels,
  type LabResultResponse,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  LAB_HISTORY_LIMIT,
  useAllLabResults,
} from '@/hooks/Labs/useLabResults';
import { formatLabRange, labResultText } from './labFormat';
import { LabFastingBadge } from './LabFastingControl';

/** The most results the server returns for this list, newest first. */
const RESULT_LIMIT = 5000;

interface LabResultsByDateProps {
  markers: LabMarker[];
  labels: LabMarkerLabels;
  /** The status badge of a result, judged against its marker. */
  statusLabel: (
    result: LabResultResponse,
    marker: LabMarker
  ) => React.ReactNode;
  onEdit: (result: LabResultResponse) => void;
  /** Opens a marker's trend. */
  onOpenMarker: (markerId: string) => void;
}

/** Every result of one test day, picked from the days that have results. */
const LabResultsByDate = ({
  markers,
  labels,
  statusLabel,
  onEdit,
  onOpenMarker,
}: LabResultsByDateProps) => {
  const { t } = useTranslation();
  const all = useAllLabResults();
  const days = useMemo(() => labResultsByDate(all.data ?? []), [all.data]);
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? days[0]?.date ?? '';
  const day = days.find((d) => d.date === date) ?? null;
  const markerById = useMemo(
    () => new Map(markers.map((m) => [m.id, m])),
    [markers]
  );

  if (all.isLoading) return <Skeleton className="h-48 w-full" />;
  if (all.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t('labs.loadFailed', 'Could not load your lab results.')}
      </p>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
      <Card>
        <CardContent className="space-y-3 p-3">
          <div className="space-y-1">
            <Label htmlFor="lab-by-date">
              {t('labs.byDate.pick', 'Date of test')}
            </Label>
            <Input
              id="lab-by-date"
              type="date"
              value={date}
              onChange={(e) => setPicked(e.target.value)}
            />
          </div>
          <ul
            className="max-h-96 divide-y overflow-y-auto rounded-md border"
            aria-label={t('labs.byDate.days', 'Days with results')}
          >
            {days.map((d) => (
              <li key={d.date}>
                <button
                  type="button"
                  aria-pressed={d.date === date}
                  onClick={() => setPicked(d.date)}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-accent ${
                    d.date === date ? 'bg-accent' : ''
                  }`}
                >
                  <span>{d.date}</span>
                  <span className="text-xs text-muted-foreground">
                    {d.results.length}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {(all.data?.length ?? 0) >= RESULT_LIMIT && (
            <p className="text-xs text-muted-foreground">
              {t(
                'labs.byDate.limit',
                'Showing your newest 5,000 results. Older days are not listed.'
              )}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {!day ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {t('labs.byDate.none', 'No results on this day.')}
            </p>
          ) : (
            <ul
              className="divide-y"
              aria-label={t('labs.byDate.resultsOn', 'Results on {{date}}', {
                date: day.date,
              })}
            >
              {day.results.map((result) => {
                const marker = markerById.get(labResultMarkerId(result));
                // A built-in marker is named from the catalog even before the
                // marker list has caught up with this result.
                const preset = LAB_MARKER_PRESETS.find(
                  (p) => p.key === result.marker_key
                );
                const name =
                  marker?.name ??
                  (preset ? labPresetName(preset, labels) : null);
                const range = formatLabRange(
                  result.ref_range_low,
                  result.ref_range_high,
                  result.unit
                );
                return (
                  <li
                    key={result.id}
                    className="flex items-center justify-between gap-2 p-3"
                  >
                    <div className="min-w-0">
                      {marker ? (
                        <button
                          type="button"
                          className="truncate text-left text-sm font-medium hover:underline"
                          onClick={() => onOpenMarker(marker.id)}
                        >
                          {marker.name}
                        </button>
                      ) : (
                        <span className="text-sm font-medium">
                          {name ??
                            t('labs.byDate.unknownMarker', 'Unknown marker')}
                        </span>
                      )}
                      <div className="text-xs text-muted-foreground">
                        {labResultText(result)}
                        {range ? ` · ${range}` : ''}
                        {result.lab_name ? ` · ${result.lab_name}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <LabFastingBadge fasting={result.fasting} />
                      {marker && statusLabel(result, marker)}
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t('common.edit', 'Edit')}
                        onClick={() => onEdit(result)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      {(all.data?.length ?? 0) >= LAB_HISTORY_LIMIT && (
        <p className="text-xs text-muted-foreground md:col-span-2">
          {t(
            'labs.historyCutOff',
            'History shows at most the newest {{count}} results.',
            { count: LAB_HISTORY_LIMIT }
          )}
        </p>
      )}
    </div>
  );
};

export default LabResultsByDate;
