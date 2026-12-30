import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** The pieces the running and cycling power cards share. */

export const PowerStat = ({
  label,
  value,
}: {
  label: string;
  value: string;
}) => (
  <div>
    <div className="text-xs text-muted-foreground">{label}</div>
    <div className="text-base font-semibold">{value}</div>
  </div>
);

interface ZoneListProps {
  seconds: readonly number[];
  /** Lowest watts of each zone, lined up with `seconds`. */
  floors: readonly number[];
  colors: readonly string[];
}

export const PowerZoneList = ({ seconds, floors, colors }: ZoneListProps) => {
  const { t } = useTranslation();
  const total = seconds.reduce((sum, s) => sum + s, 0);
  return seconds.map((value, index) => (
    <div key={index} className="mb-2">
      <div className="flex justify-between text-sm mb-1">
        <span>
          {t('reports.activityReport.runPower.zone', { zone: index + 1 })}{' '}
          <span className="text-xs text-muted-foreground">
            {t('reports.activityReport.runPower.zoneFrom', {
              watts: floors[index] ?? 0,
            })}
          </span>
        </span>
        <span className="text-muted-foreground">
          {/* Under a minute would round to "0 min" and read as none. */}
          {value > 0 && value < 60
            ? t('reports.activityReport.runPower.underOneMinute')
            : t('reports.activityReport.runPower.minutes', {
                count: Math.round(value / 60),
              })}
        </span>
      </div>
      <div className="h-2 rounded-full bg-muted overflow-hidden">
        <div
          className="h-2 rounded-full"
          style={{
            width: `${total > 0 ? Math.round((value / total) * 100) : 0}%`,
            backgroundColor: colors[index],
          }}
        />
      </div>
    </div>
  ));
};

interface EditorProps {
  /** Base of the `data-testid`s. */
  testId: string;
  setWatts: number | null;
  min: number;
  max: number;
  isSaving: boolean;
  save: (value: number | null, onSaved?: () => void) => void;
  inputLabel: string;
  setLabel: string;
  changeLabel: string;
}

/** Sets, changes or clears one of the person's own threshold powers. */
export const PowerThresholdEditor = ({
  testId,
  setWatts,
  min,
  max,
  isSaving,
  save,
  inputLabel,
  setLabel,
  changeLabel,
}: EditorProps) => {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const parsed = Number(draft);
  const draftValid = Number.isInteger(parsed) && parsed >= min && parsed <= max;
  const saveWatts = (watts: number | null) =>
    save(watts, () => setEditing(false));

  return (
    <div className="mt-4" data-testid={testId}>
      {editing ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="number"
            inputMode="numeric"
            className="w-32"
            value={draft}
            min={min}
            max={max}
            aria-label={inputLabel}
            data-testid={`${testId}-input`}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button
            size="sm"
            disabled={!draftValid || isSaving}
            data-testid={`${testId}-save`}
            onClick={() => saveWatts(parsed)}
          >
            {t('common.save')}
          </Button>
          {setWatts !== null && (
            <Button
              size="sm"
              variant="outline"
              disabled={isSaving}
              data-testid={`${testId}-clear`}
              onClick={() => saveWatts(null)}
            >
              {t('reports.activityReport.runPower.useEstimate')}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
            {t('common.cancel')}
          </Button>
        </div>
      ) : (
        <Button
          size="sm"
          variant="outline"
          data-testid={`${testId}-edit`}
          onClick={() => {
            setDraft(setWatts !== null ? String(setWatts) : '');
            setEditing(true);
          }}
        >
          {setWatts !== null ? changeLabel : setLabel}
        </Button>
      )}
    </div>
  );
};
