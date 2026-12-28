import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { PaceByZone, PaceByZoneTrend } from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatPace } from '@/utils/activityReportUtil';

const KM_PER_MILE = 1.609344;

interface PaceByZoneCardProps {
  zones: readonly PaceByZone[];
  distanceUnit: 'km' | 'miles';
}

/** "-5s" / "+2s" for a change in seconds. */
const signedSeconds = (seconds: number): string => {
  const rounded = Math.round(seconds);
  return `${rounded > 0 ? '+' : ''}${rounded}s`;
};

const zoneName = (t: TFunction, zone: number): string =>
  zone === 2
    ? t('exerciseAnalytics.cardio.paceByZone.zone2', 'Zone 2 Easy Aerobic')
    : t('exerciseAnalytics.cardio.paceByZone.zone3', 'Zone 3 Tempo');

const verdict = (
  t: TFunction,
  trend: PaceByZoneTrend,
  change: string
): string => {
  const options = { change, count: trend.months };
  if (trend.direction === 'faster') {
    return t('exerciseAnalytics.cardio.paceByZone.faster', {
      ...options,
      defaultValue_one:
        'Getting faster at the same effort ({{change}} over {{count}} month)',
      defaultValue_other:
        'Getting faster at the same effort ({{change}} over {{count}} months)',
    });
  }
  if (trend.direction === 'slower') {
    return t('exerciseAnalytics.cardio.paceByZone.slower', {
      ...options,
      defaultValue_one:
        'Slower at the same effort ({{change}} over {{count}} month)',
      defaultValue_other:
        'Slower at the same effort ({{change}} over {{count}} months)',
    });
  }
  return t('exerciseAnalytics.cardio.paceByZone.steady', {
    ...options,
    defaultValue_one: 'Steady over {{count}} month',
    defaultValue_other: 'Steady over {{count}} months',
  });
};

/** How fast the person runs at the same effort, month by month. */
export const PaceByZoneCard = ({
  zones,
  distanceUnit,
}: PaceByZoneCardProps) => {
  const { t, i18n } = useTranslation();
  const perUnit = distanceUnit === 'miles' ? KM_PER_MILE : 1;
  const monthLabel = (month: string) =>
    new Date(
      Number(month.slice(0, 4)),
      Number(month.slice(5, 7)) - 1,
      1
    ).toLocaleDateString(i18n.language, { month: 'short' });

  return (
    <Card className="shadow-sm border" data-testid="pace-by-zone">
      <CardHeader>
        <CardTitle className="text-lg font-semibold">
          {t(
            'exerciseAnalytics.cardio.paceByZone.title',
            'Pace by Heart Rate Zone'
          )}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          {t(
            'exerciseAnalytics.cardio.paceByZone.subtitle',
            'Your average pace each month at the same effort. Labelled warm-up, recovery and cool-down laps are left out.'
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {zones.map((zone) => (
          <div key={zone.zone} data-testid={`pace-zone-${zone.zone}`}>
            <p className="text-sm font-semibold mb-1">
              {zoneName(t, zone.zone)}
            </p>
            <div className="grid grid-cols-4 gap-2">
              {zone.months.map((month) => (
                <div key={month.month}>
                  <p className="text-xs text-muted-foreground">
                    {monthLabel(month.month)}
                  </p>
                  <p className="font-semibold text-sm">
                    {month.paceSecondsPerKm === null
                      ? '—'
                      : formatPace(
                          (month.paceSecondsPerKm * perUnit) / 60,
                          distanceUnit
                        )}
                  </p>
                  {month.changeSeconds !== null && (
                    <p className="text-xs text-muted-foreground">
                      {signedSeconds(month.changeSeconds * perUnit)}
                    </p>
                  )}
                </div>
              ))}
            </div>
            {zone.trend && (
              <p className="text-xs text-muted-foreground mt-1">
                {verdict(
                  t,
                  zone.trend,
                  signedSeconds(zone.trend.changeSeconds * perUnit)
                )}
              </p>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
};
