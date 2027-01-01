import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Area,
  AreaChart,
  ReferenceArea,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import {
  deriveGpsTrackMetrics,
  formatRaceTime,
  trimRatios,
  MIN_TRIMMED_SECONDS,
  type ActivityTrimState,
  type TrimActivityRequest,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Slider } from '@/components/ui/slider';
import { usePreferences } from '@/contexts/PreferencesContext';
import ActivityReportMap from './ActivityReportMap';

const CHART_POINTS = 300;

interface TrimActivityDialogProps {
  state: ActivityTrimState;
  saving: boolean;
  onClose: () => void;
  onSave: (window: TrimActivityRequest) => void;
}

const TrimActivityDialog = ({
  state,
  saving,
  onClose,
  onSave,
}: TrimActivityDialogProps) => {
  const { t } = useTranslation();
  const { distanceUnit, convertDistance } = usePreferences();
  const points = useMemo(
    () => deriveGpsTrackMetrics(state.points),
    [state.points]
  );
  const startMs = Date.parse(points[0]?.t ?? '');
  const seconds = useMemo(
    () => points.map((p) => (Date.parse(p.t) - startMs) / 1000),
    [points, startMs]
  );
  const total = seconds[seconds.length - 1] ?? 0;
  const secondsAt = (instant: string | null | undefined, fallback: number) =>
    instant ? (Date.parse(instant) - startMs) / 1000 : fallback;

  // Opens on the current trim, else on the suggested end. Nothing is cut
  // until Save.
  const [from, setFrom] = useState(() => secondsAt(state.keep_from, 0));
  const [to, setTo] = useState(() =>
    secondsAt(state.keep_to ?? state.suggestion?.at, total)
  );

  const firstKept = Math.max(
    0,
    seconds.findIndex((s) => s >= from)
  );
  const lastKept = seconds.reduce(
    (last, s, index) => (s <= to ? index : last),
    firstKept
  );
  const window = {
    keep_from: points[firstKept]?.t ?? '',
    keep_to: points[lastKept]?.t ?? '',
  };
  const ratios = trimRatios(points, window);
  const distanceKm =
    state.distance_km === null ? null : state.distance_km * ratios.distance;
  const minutes =
    state.duration_minutes === null
      ? null
      : state.duration_minutes * ratios.time;
  const distance =
    distanceKm === null
      ? null
      : convertDistance(distanceKm, 'km', distanceUnit);

  const chart = useMemo(() => {
    const step = Math.max(1, Math.ceil(points.length / CHART_POINTS));
    return points
      .filter((_, index) => index % step === 0)
      .map((p, index) => ({
        seconds: seconds[index * step] ?? 0,
        speed: p.speed ?? 0,
      }));
  }, [points, seconds]);

  const position = (index: number) => {
    const p = points[index];
    return p?.lat === undefined || p.lon === undefined
      ? []
      : [{ lat: p.lat, lon: p.lon }];
  };
  const range = (first: number, last: number) =>
    points.slice(first, last).flatMap((_, i) => position(first + i));

  const changed =
    window.keep_from !== (state.keep_from ?? points[0]?.t) ||
    window.keep_to !== (state.keep_to ?? points[points.length - 1]?.t);
  // The saved window runs between the retained samples, not the handles.
  const keptStart = Date.parse(points[firstKept]?.t ?? '');
  const keptEnd = Date.parse(points[lastKept]?.t ?? '');
  const tooShort = (keptEnd - keptStart) / 1000 < MIN_TRIMMED_SECONDS;
  const clock = (value: number) => formatRaceTime(Math.round(value));

  const handle = (
    label: string,
    value: number,
    onChange: (next: number) => void
  ) => (
    <div className="space-y-2">
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {clock(value)}
        </span>
      </div>
      <Slider
        aria-label={label}
        valueText={clock(value)}
        min={0}
        // The slider steps in whole seconds, so its end is rounded up and a
        // value past the recording is read as the recording's end.
        max={Math.ceil(total)}
        step={1}
        value={[value]}
        onValueChange={([next]) =>
          next !== undefined && onChange(Math.min(next, total))
        }
      />
    </div>
  );

  const figure = (label: string, value: string) => (
    <div className="rounded-md border p-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('reports.trim.title', 'Trim activity')}</DialogTitle>
          <DialogDescription>
            {t(
              'reports.trim.description',
              'The shaded parts will be removed. You can undo this at any time.'
            )}
          </DialogDescription>
        </DialogHeader>

        {!state.trimmed && state.suggestion && (
          <p className="rounded-md bg-muted p-3 text-sm">
            {state.suggestion.reason === 'too_fast'
              ? t(
                  'reports.trim.suggestedTooFast',
                  'The end is faster than a person can run, so the end handle has been placed where that starts.'
                )
              : t(
                  'reports.trim.suggestedStopped',
                  'The recording stays in one place at the end, so the end handle has been placed where you stopped.'
                )}
          </p>
        )}

        <ActivityReportMap
          polylineData={range(firstKept, lastKept + 1)}
          removed={[range(0, firstKept + 1), range(lastKept, points.length)]}
          height={220}
        />

        <div
          className="h-28"
          aria-label={t('reports.trim.speedChart', 'Speed over time')}
          role="img"
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chart} margin={{ left: 0, right: 0 }}>
              <XAxis dataKey="seconds" type="number" domain={[0, total]} hide />
              <YAxis hide />
              <Area
                dataKey="speed"
                stroke="currentColor"
                fill="currentColor"
                fillOpacity={0.15}
                isAnimationActive={false}
              />
              {from > 0 && (
                <ReferenceArea x1={0} x2={from} fill="red" fillOpacity={0.2} />
              )}
              {to < total && (
                <ReferenceArea
                  x1={to}
                  x2={total}
                  fill="red"
                  fillOpacity={0.2}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {handle(t('reports.trim.start', 'Start'), from, (next) =>
          setFrom(Math.min(next, to - MIN_TRIMMED_SECONDS))
        )}
        {handle(t('reports.trim.end', 'End'), to, (next) =>
          setTo(Math.max(next, from + MIN_TRIMMED_SECONDS))
        )}

        <div className="grid grid-cols-3 gap-2">
          {figure(
            t('reports.trim.distance', 'Distance'),
            distance === null
              ? '–'
              : `${distance.toFixed(2)} ${distanceUnit === 'miles' ? 'mi' : distanceUnit}`
          )}
          {figure(
            t('reports.trim.time', 'Time'),
            minutes === null ? '–' : clock(minutes * 60)
          )}
          {figure(
            t('reports.trim.pace', 'Pace'),
            distance && minutes
              ? `${clock((minutes * 60) / distance)} /${distanceUnit === 'miles' ? 'mi' : distanceUnit}`
              : '–'
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            disabled={!changed || tooShort || saving}
            onClick={() => onSave(window)}
          >
            {t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default TrimActivityDialog;
