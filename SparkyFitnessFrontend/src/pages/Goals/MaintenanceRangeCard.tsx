import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Scale } from 'lucide-react';
import {
  suggestedMaintenanceRange,
  type MaintenanceRangeResponse,
  type MaintenanceReviewPeriod,
} from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useMaintenanceRange,
  useMaintenanceRangeActions,
  useMaintenanceReview,
} from '@/hooks/Onboarding/useMaintenanceRange';

/** Range weights are typed and shown in kg or lbs; st_lbs people use lbs. */
function useRangeUnit() {
  const { weightUnit, convertWeight } = usePreferences();
  const unit = weightUnit === 'kg' ? 'kg' : 'lbs';
  return {
    unit,
    fromKg: (kg: number) => Math.round(convertWeight(kg, 'kg', unit) * 10) / 10,
    toKg: (value: number) => convertWeight(value, unit, 'kg'),
  };
}

function RangeForm({
  data,
  onDone,
}: {
  data: MaintenanceRangeResponse;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { unit, fromKg, toKg } = useRangeUnit();
  const { save } = useMaintenanceRangeActions();
  const suggested =
    data.trendKg === null
      ? null
      : suggestedMaintenanceRange(fromKg(data.trendKg));
  const [low, setLow] = useState(() =>
    String(data.range ? fromKg(data.range.lowKg) : (suggested?.low ?? ''))
  );
  const [high, setHigh] = useState(() =>
    String(data.range ? fromKg(data.range.highKg) : (suggested?.high ?? ''))
  );
  const lowValue = Number(low);
  const highValue = Number(high);
  const valid = lowValue > 0 && highValue > lowValue;

  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid) return;
        save.mutate(
          { range: { lowKg: toKg(lowValue), highKg: toKg(highValue) } },
          { onSuccess: onDone }
        );
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="maintenance-low">
          {t('goals.maintenanceRange.low', 'From ({{unit}})', { unit })}
        </Label>
        <Input
          id="maintenance-low"
          type="number"
          inputMode="decimal"
          step="0.1"
          className="w-28"
          value={low}
          onChange={(e) => setLow(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="maintenance-high">
          {t('goals.maintenanceRange.high', 'To ({{unit}})', { unit })}
        </Label>
        <Input
          id="maintenance-high"
          type="number"
          inputMode="decimal"
          step="0.1"
          className="w-28"
          value={high}
          onChange={(e) => setHigh(e.target.value)}
        />
      </div>
      <Button type="submit" disabled={!valid || save.isPending}>
        {t('goals.maintenanceRange.save', 'Save range')}
      </Button>
    </form>
  );
}

function Review() {
  const { t } = useTranslation();
  const { energyUnit, convertEnergy, getEnergyUnitString } = usePreferences();
  const { data } = useMaintenanceReview(true);
  if (!data) return null;

  const energy = (kcal: number | null) =>
    kcal === null
      ? '-'
      : `${Math.round(convertEnergy(kcal, 'kcal', energyUnit))} ${getEnergyUnitString(energyUnit)}`;
  const count = (value: number | null) =>
    value === null ? '-' : value.toLocaleString();
  const rows: [string, (p: MaintenanceReviewPeriod) => string][] = [
    [
      t('goals.maintenanceRange.averageCalories', 'Average calories logged'),
      (p) => energy(p.averageCalories),
    ],
    [
      t('goals.maintenanceRange.loggedDays', 'Days with food logged'),
      (p) => count(p.loggedDays),
    ],
    [
      t('goals.maintenanceRange.averageSteps', 'Average steps'),
      (p) => count(p.averageSteps),
    ],
    [
      t('goals.maintenanceRange.workoutDays', 'Days with a workout'),
      (p) => count(p.workoutDays),
    ],
  ];

  return (
    <div className="space-y-2" data-testid="maintenance-review">
      <table className="w-full max-w-lg">
        <thead>
          <tr className="text-left">
            <th />
            <th className="font-medium">
              {t('goals.maintenanceRange.lastFourWeeks', 'Last 4 weeks')}
            </th>
            <th className="font-medium">
              {t('goals.maintenanceRange.fourWeeksBefore', '4 weeks before')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td className="pr-4">{label}</td>
              <td className="text-foreground">{value(data.recent)}</td>
              <td>{value(data.previous)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.maintenanceCalories !== null && (
        <p>
          {t(
            'goals.maintenanceRange.estimate',
            'Your maintenance estimate is about {{energy}} a day.',
            { energy: energy(data.maintenanceCalories) }
          )}
        </p>
      )}
    </div>
  );
}

/**
 * Keeping weight off. On Goals it shows and edits the range; on the weight
 * report it asks for one, gives the heads-up, or says how long it has held.
 * Plain wording only: it never judges, and never changes a calorie target.
 */
export function MaintenanceRangeCard({
  place,
}: {
  place: 'goals' | 'reports';
}) {
  const { t } = useTranslation();
  const { data } = useMaintenanceRange();
  const { save, dismiss } = useMaintenanceRangeActions();
  const { unit, fromKg } = useRangeUnit();
  const [editing, setEditing] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  if (!data || !data.maintaining || !data.available) return null;
  const { card, range, trendKg, monthsInRange } = data;
  const headsUp = place === 'reports' && (card === 'above' || card === 'below');
  const asking = card === 'ask';
  const showRange = place === 'goals' && (range !== null || data.trendKg);
  const months = place === 'reports' && monthsInRange !== null;
  if (!headsUp && !asking && !showRange && !months && !editing) return null;

  if (months && !headsUp && !editing) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('goals.maintenanceRange.months', {
          count: monthsInRange ?? 0,
          defaultValue_one: 'In your range for {{count}} month.',
          defaultValue_other: 'In your range for {{count}} months.',
        })}
      </p>
    );
  }

  const weight = trendKg === null ? '' : `${fromKg(trendKg)} ${unit}`;
  const title = headsUp
    ? card === 'above'
      ? t(
          'goals.maintenanceRange.aboveTitle',
          'Your trend is {{weight}}, a little above your range.',
          { weight }
        )
      : t(
          'goals.maintenanceRange.belowTitle',
          'Your trend is {{weight}}, a little below your range.',
          { weight }
        )
    : asking
      ? t('goals.maintenanceRange.askTitle', 'Pick a range to stay in')
      : t('goals.maintenanceRange.title', 'Your maintenance range');

  return (
    <Card data-testid="maintenance-range-card">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center">
          <Scale className="w-4 h-4 mr-2 shrink-0" />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm text-muted-foreground">
        {headsUp && card === 'above' && (
          <p>
            {t(
              'goals.maintenanceRange.aboveBody',
              'Small changes are easiest now. Things people check: portions, snacks and drinks, weekends, steps.'
            )}
          </p>
        )}
        {headsUp && data.stoppedMedicine && (
          <p>
            {t(
              'goals.maintenanceRange.stoppedMedicine',
              'Some gain is common after stopping. Your doctor can help.'
            )}
          </p>
        )}
        {headsUp && card === 'below' && (
          <p>
            {t(
              'goals.maintenanceRange.belowBody',
              "If you weren't trying to lose, mention it to your doctor."
            )}
          </p>
        )}
        {asking && !range && (
          <p>
            {t(
              'goals.maintenanceRange.askBody',
              'Normal ups and downs stay inside it. You hear from us only if your weight trend leaves it for a week.'
            )}
          </p>
        )}
        {!headsUp && !asking && range && (
          <p className="text-foreground">
            {t(
              'goals.maintenanceRange.current',
              '{{low}} to {{high}} {{unit}}',
              { low: fromKg(range.lowKg), high: fromKg(range.highKg), unit }
            )}
          </p>
        )}

        {(asking || editing) && (
          <RangeForm data={data} onDone={() => setEditing(false)} />
        )}

        <div className="flex flex-wrap gap-2">
          {headsUp && card === 'above' && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setReviewing((open) => !open)}
              aria-expanded={reviewing}
            >
              {t('goals.maintenanceRange.seeReview', 'See my last 4 weeks')}
            </Button>
          )}
          {!asking && !editing && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditing(true)}
            >
              {range
                ? t('goals.maintenanceRange.change', 'Change my range')
                : t('goals.maintenanceRange.pick', 'Pick a range')}
            </Button>
          )}
          {editing && (
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              {t('goals.maintenanceRange.cancel', 'Cancel')}
            </Button>
          )}
          {headsUp && (
            <Button
              variant="ghost"
              size="sm"
              disabled={dismiss.isPending}
              onClick={() => dismiss.mutate()}
            >
              {t('goals.maintenanceRange.notNow', 'Not now')}
            </Button>
          )}
          {asking && (
            <Button
              variant="ghost"
              size="sm"
              disabled={save.isPending}
              onClick={() => save.mutate({ range: null })}
            >
              {t('goals.maintenanceRange.noThanks', 'No thanks')}
            </Button>
          )}
        </div>
        {headsUp && reviewing && <Review />}
      </CardContent>
    </Card>
  );
}
