import {
  bodyBatteryLevel,
  sourceDisplayName,
  STRESS_BANDS,
  stressBand,
  type BodyBatteryEvent,
  type BodyBatteryLevel,
  type BodyBatteryStressDay,
  type StressBand,
} from '@workspace/shared';
import type { TFunction } from 'i18next';
import { BatteryCharging } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useKineticsClock } from '@/hooks/useKineticsClock';
import {
  BODY_BATTERY_LEVEL_COLORS,
  STRESS_BAND_COLORS,
} from '@/utils/bodyBatteryColors';
import { BodyBatteryEventIcon } from './BodyBatteryEventIcon';
import BodyBatteryStressChart from './BodyBatteryStressChart';

const levelLabel = (t: TFunction, level: BodyBatteryLevel): string => {
  switch (level) {
    case 'low':
      return t('bodyBatteryStress.level.low', 'Low');
    case 'moderate':
      return t('bodyBatteryStress.level.moderate', 'Moderate');
    case 'good':
      return t('bodyBatteryStress.level.good', 'Good');
    case 'excellent':
      return t('bodyBatteryStress.level.excellent', 'Excellent');
  }
};

const bandLabel = (t: TFunction, band: StressBand): string => {
  switch (band) {
    case 'rest':
      return t('bodyBatteryStress.band.rest', 'Rest');
    case 'low':
      return t('bodyBatteryStress.band.low', 'Low');
    case 'medium':
      return t('bodyBatteryStress.band.medium', 'Medium');
    case 'high':
      return t('bodyBatteryStress.band.high', 'High');
  }
};

interface StatProps {
  title: string;
  value: number;
  color: string;
  word: string;
  details: string[];
}

const Stat = ({ title, value, color, word, details }: StatProps) => (
  <div className="flex-1">
    <p className="text-xs font-medium text-muted-foreground">{title}</p>
    <div className="flex items-baseline gap-2">
      <span className="text-4xl font-bold tabular-nums tracking-tight">
        {value}
      </span>
      <span className="flex items-center gap-1.5 text-sm font-medium">
        <span
          className="h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: color }}
        />
        {word}
      </span>
    </div>
    <p className="text-xs text-muted-foreground">{details.join(' · ')}</p>
  </div>
);

interface BodyBatteryStressCardProps {
  day: BodyBatteryStressDay;
}

/**
 * A day of Body Battery and stress on one chart, as the watch reported them, and
 * the sleep and workouts that charged or drained it.
 */
const BodyBatteryStressCard = ({ day }: BodyBatteryStressCardProps) => {
  const { t } = useTranslation();
  const clock = useKineticsClock();
  const { bodyBattery, stress, points, events } = day;
  const factors = events.filter((event) => !event.endsLater);
  const sources = [
    ...new Set(
      [bodyBattery?.source, stress?.source]
        .filter((source) => source !== undefined)
        .map(sourceDisplayName)
    ),
  ];
  // Without readings through the day there is no latest level, only the peak.
  const batteryValue = bodyBattery?.latest?.value ?? bodyBattery?.highest;
  const batteryName = t('bodyBatteryStress.bodyBattery', 'Body Battery');
  const stressName = t('bodyBatteryStress.stress', 'Stress');

  const duration = (seconds: number) => {
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    return hours > 0
      ? t('bodyBatteryStress.hoursMinutes', '{{hours}}h {{minutes}}m', {
          hours,
          minutes: minutes % 60,
        })
      : t('bodyBatteryStress.minutes', '{{minutes}}m', { minutes });
  };

  const eventName = (event: BodyBatteryEvent): string => {
    switch (event.kind) {
      case 'sleep':
        return t('bodyBatteryStress.event.sleep', 'Sleep');
      case 'nap':
        return t('bodyBatteryStress.event.nap', 'Nap');
      case 'workout':
        return event.name ?? t('bodyBatteryStress.event.workout', 'Workout');
    }
  };

  return (
    <Card className="w-full overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BatteryCharging className="h-5 w-5 shrink-0 text-emerald-500" />
            <CardTitle className="text-base font-bold">
              {t('bodyBatteryStress.title', 'Body Battery & Stress')}
            </CardTitle>
          </div>
          <Badge variant="secondary">{sources.join(' · ')}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 pt-0">
        <div className="flex flex-wrap gap-3">
          {bodyBattery && batteryValue != null && (
            <Stat
              title={batteryName}
              value={batteryValue}
              color={BODY_BATTERY_LEVEL_COLORS[bodyBatteryLevel(batteryValue)]}
              word={levelLabel(t, bodyBatteryLevel(batteryValue))}
              details={[
                bodyBattery.latest
                  ? t('bodyBatteryStress.asOf', 'At {{time}}', {
                      time: clock.time(bodyBattery.latest.atMs),
                    })
                  : t('bodyBatteryStress.dayPeak', "The day's peak"),
                ...(bodyBattery.charged !== null && bodyBattery.drained !== null
                  ? [
                      t(
                        'bodyBatteryStress.chargedDrained',
                        '+{{charged}} / -{{drained}}',
                        {
                          charged: bodyBattery.charged,
                          drained: bodyBattery.drained,
                        }
                      ),
                    ]
                  : []),
              ]}
            />
          )}
          {stress && (
            <Stat
              title={stressName}
              value={stress.average}
              color={STRESS_BAND_COLORS[stressBand(stress.average)]}
              word={bandLabel(t, stressBand(stress.average))}
              details={[
                t('bodyBatteryStress.dayAverage', 'Average for the day'),
                ...(stress.highest !== null
                  ? [
                      t('bodyBatteryStress.max', 'Max {{value}}', {
                        value: stress.highest,
                      }),
                    ]
                  : []),
              ]}
            />
          )}
        </div>

        {points.length > 0 && (
          <>
            <BodyBatteryStressChart
              points={points}
              events={events}
              clock={clock}
              batteryName={batteryName}
              stressName={stressName}
              eventName={eventName}
            />
            <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {bodyBattery?.latest && (
                <span className="flex items-center gap-1.5">
                  <span className="h-[3px] w-4 rounded-full bg-foreground" />
                  {batteryName}
                </span>
              )}
              {stress?.bandSeconds &&
                STRESS_BANDS.map((band) => (
                  <span key={band} className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: STRESS_BAND_COLORS[band] }}
                    />
                    {`${bandLabel(t, band)} ${duration(stress.bandSeconds?.[band] ?? 0)}`}
                  </span>
                ))}
            </div>
          </>
        )}

        {factors.length > 0 && (
          <ul
            aria-label={t('bodyBatteryStress.factors', 'What changed it')}
            className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]"
          >
            {factors.map((event) => (
              <li
                key={event.id}
                className="flex items-center gap-3 rounded-xl bg-muted/50 px-3 py-2"
              >
                <BodyBatteryEventIcon kind={event.kind} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {eventName(event)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {duration(event.seconds)}
                  </p>
                </div>
                {event.change !== null && (
                  <span className="text-lg font-semibold tabular-nums">
                    {event.change > 0 ? `+${event.change}` : event.change}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
};

export default BodyBatteryStressCard;
