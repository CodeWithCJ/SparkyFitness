import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Line, LineChart, ResponsiveContainer, YAxis } from 'recharts';
import { addDays, computeWeightTrend, todayInZone } from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Scale } from 'lucide-react';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useRecentStandardMeasurements } from '@/hooks/CheckIn/useCheckIn';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { useAuth } from '@/hooks/useAuth';

const HISTORY_DAYS = 60;

interface TrendPoint {
  date: string;
  weight: number;
}

/** Change from the smoothed trend `days` ago to now, or null with no older weigh-in. */
function changeOver(
  points: readonly { date: string; trend: number }[],
  days: number
): number | null {
  const last = points[points.length - 1];
  if (!last) return null;
  const cutoff = addDays(last.date, -days);
  const earlier = [...points].reverse().find((p) => p.date <= cutoff);
  return earlier ? last.trend - earlier.trend : null;
}

const WeightWidgetCard = () => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const {
    weightUnit,
    convertWeight,
    timezone,
    weightTrendSmoothing,
    weightTrendEmaAlpha,
  } = usePreferences();
  const endDate = todayInZone(timezone);
  const startDate = addDays(endDate, -HISTORY_DAYS);
  const { data: rows, isLoading } = useRecentStandardMeasurements(
    startDate,
    endDate
  );
  const { data: profile } = useProfileQuery(user?.id);

  const unit = weightUnit === 'st_lbs' ? 'lbs' : weightUnit;
  // Weights are stored in kg; everything is converted only when drawn.
  const show = (kg: number) => convertWeight(kg, 'kg', unit);

  const data = useMemo(() => {
    const samples = (rows ?? []).flatMap((r) =>
      r.weight ? [{ date: r.entry_date, weight: Number(r.weight) }] : []
    );
    const trend = computeWeightTrend(samples, {
      method: weightTrendSmoothing,
      alpha: weightTrendEmaAlpha,
    });
    const latest = samples.length
      ? samples.reduce((a, b) => (a.date >= b.date ? a : b))
      : null;
    return { samples, trend, latest };
  }, [rows, weightTrendSmoothing, weightTrendEmaAlpha]);

  const spark: TrendPoint[] = data.trend.map((p) => ({
    date: p.date,
    weight: show(p.trend),
  }));
  const target = profile?.target_weight ? Number(profile.target_weight) : null;

  const delta = (days: number) => {
    const change = changeOver(data.trend, days);
    if (change == null) return '—';
    const v = show(change);
    return `${v > 0 ? '+' : ''}${v.toFixed(1)} ${unit}`;
  };

  return (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Scale className="h-4 w-4" />
          {t('diary.weight.title', 'Weight')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : !data.latest ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'diary.weight.empty',
              'No weight logged yet. Add one in Check-in.'
            )}
          </p>
        ) : (
          <div className="space-y-3">
            <div>
              <div className="text-3xl font-semibold" data-testid="weight-now">
                {show(data.latest.weight).toFixed(1)} {unit}
              </div>
              <div className="text-xs text-muted-foreground">
                {t('diary.weight.logged', 'Logged {{date}}', {
                  date: data.latest.date,
                })}
              </div>
            </div>
            {spark.length > 1 && (
              <div className="h-14">
                <ResponsiveContainer width="100%" height="100%" debounce={100}>
                  <LineChart data={spark}>
                    <YAxis hide domain={['dataMin - 0.5', 'dataMax + 0.5']} />
                    <Line
                      type="monotone"
                      dataKey="weight"
                      stroke="hsl(var(--primary))"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
            <dl className="grid grid-cols-3 gap-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t('diary.weight.change7', '7 days')}
                </dt>
                <dd data-testid="weight-change-7">{delta(7)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t('diary.weight.change30', '30 days')}
                </dt>
                <dd data-testid="weight-change-30">{delta(30)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t('diary.weight.goal', 'Goal')}
                </dt>
                <dd data-testid="weight-goal">
                  {target ? `${show(target).toFixed(1)} ${unit}` : '—'}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default WeightWidgetCard;
