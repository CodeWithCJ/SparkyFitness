import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  YAxis,
} from 'recharts';
import {
  addDays,
  computeDailyWeightTrend,
  todayInZone,
} from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Scale } from 'lucide-react';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useRecentStandardMeasurements } from '@/hooks/CheckIn/useCheckIn';
import { useMostRecentWeightQuery } from '@/hooks/Diary/useDailyProgress';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { useAuth } from '@/hooks/useAuth';
import { formatWeight } from '@/utils/numberFormatting';

const HISTORY_DAYS = 60;

interface TrendPoint {
  date: string;
  trend: number;
  /** The weigh-in itself; null on a day the trend only fills in. */
  logged: number | null;
}

/**
 * Change in the smoothed trend over the `days` that end at the latest weigh-in,
 * at exactly that many days before it. Null when the history does not reach
 * back that far.
 */
function changeOver(
  daily: readonly { date: string; trend: number }[],
  days: number
): number | null {
  const last = daily[daily.length - 1];
  if (!last) return null;
  const cutoff = addDays(last.date, -days);
  const earlier = daily.find((p) => p.date === cutoff);
  return earlier ? last.trend - earlier.trend : null;
}

/**
 * The points of the line that carry a value: first, last, lowest and highest.
 * One point is often two of them, so each index appears once. The label goes
 * under the line at the low and over it everywhere else.
 */
function markedPoints(
  points: readonly TrendPoint[]
): Map<number, 'above' | 'below'> {
  const values = points.map((p) => p.trend);
  const low = values.indexOf(Math.min(...values));
  const high = values.indexOf(Math.max(...values));
  return new Map(
    [0, points.length - 1, low, high].map((i) => [
      i,
      i === low && low !== high ? 'below' : 'above',
    ])
  );
}

const WeightWidgetCard = () => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const {
    weightUnit,
    convertWeight,
    timezone,
    formatDateInUserTimezone,
    weightTrendSmoothing,
    weightTrendEmaAlpha,
  } = usePreferences();
  const endDate = todayInZone(timezone);
  const startDate = addDays(endDate, -HISTORY_DAYS);
  const {
    data: rows,
    isLoading,
    isError,
    dataUpdatedAt: historyReadAt,
  } = useRecentStandardMeasurements(startDate, endDate);
  const { data: profile } = useProfileQuery(user?.id);
  // The newest weigh-in whatever its age; the range above only feeds the line
  // and the changes.
  const {
    data: mostRecent,
    isLoading: isLoadingRecent,
    isError: isRecentError,
    dataUpdatedAt: recentReadAt,
  } = useMostRecentWeightQuery();

  const unit = weightUnit === 'st_lbs' ? 'lbs' : weightUnit;
  // Weights are stored in kg; everything is converted only when drawn.
  const show = (kg: number) => convertWeight(kg, 'kg', unit);
  // A single weight reads in stones and pounds for those who chose it, as on
  // Check-in; the chart and the changes stay in pounds.
  const showWeight = (kg: number) =>
    weightUnit === 'st_lbs'
      ? formatWeight(kg, weightUnit)
      : `${show(kg).toFixed(1)} ${unit}`;

  // After a failed refresh the cached history can be older than the newest
  // weigh-in. It gives way only to one that was read successfully and later.
  const staleHistory =
    isError &&
    !isRecentError &&
    mostRecent?.weight != null &&
    recentReadAt > historyReadAt;

  const data = useMemo(() => {
    const samples = (staleHistory ? [] : (rows ?? [])).flatMap((r) =>
      r.weight ? [{ date: r.entry_date, weight: Number(r.weight) }] : []
    );
    const daily = computeDailyWeightTrend(samples, {
      method: weightTrendSmoothing,
      alpha: weightTrendEmaAlpha,
    });
    const latest = samples.length
      ? samples.reduce((a, b) => (a.date >= b.date ? a : b))
      : null;
    return { samples, daily, latest };
  }, [rows, staleHistory, weightTrendSmoothing, weightTrendEmaAlpha]);

  const loggedByDate = new Map(data.samples.map((s) => [s.date, s.weight]));
  const spark: TrendPoint[] = data.daily.map((p) => {
    const logged = loggedByDate.get(p.date);
    return {
      date: p.date,
      trend: show(p.trend),
      logged: logged == null ? null : show(logged),
    };
  });
  const marks = markedPoints(spark);
  const target = profile?.target_weight ? Number(profile.target_weight) : null;
  const goalLine = target ? show(target) : null;

  const latestKg =
    data.latest?.weight ??
    (mostRecent?.weight != null ? Number(mostRecent.weight) : null);

  const delta = (days: number) => {
    const change = changeOver(data.daily, days);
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
        {isLoading || isLoadingRecent ? (
          <Skeleton className="h-24 w-full" />
        ) : latestKg === null && (isError || isRecentError) ? (
          <p className="text-sm text-muted-foreground">
            {t('diary.weight.unavailable', 'Weight could not be loaded.')}
          </p>
        ) : latestKg === null ? (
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
                {showWeight(latestKg)}
              </div>
              <div className="text-xs text-muted-foreground">
                {data.latest
                  ? t(
                      'diary.weight.logged',
                      'Logged {{date}}. Changes end at this weigh-in.',
                      { date: formatDateInUserTimezone(data.latest.date) }
                    )
                  : rows &&
                    // A refresh that failed keeps the old, empty list.
                    !isError &&
                    // Only a history that loaded and holds nothing says the
                    // weigh-in is older; a failed read claims nothing.
                    t(
                      'diary.weight.loggedEarlier',
                      'Logged more than {{days}} days ago',
                      { days: HISTORY_DAYS }
                    )}
              </div>
            </div>
            {spark.length > 1 && (
              <div className="h-32">
                <ResponsiveContainer width="100%" height="100%" debounce={100}>
                  <LineChart
                    data={spark}
                    // Room for the value labels around the line.
                    margin={{ top: 16, right: 6, bottom: 16, left: 6 }}
                  >
                    <YAxis
                      hide
                      // The scale stretches to the goal, so its line is on the
                      // chart however far off it is.
                      domain={[
                        (min: number) => Math.min(min, goalLine ?? min),
                        (max: number) => Math.max(max, goalLine ?? max),
                      ]}
                    />
                    {goalLine != null && (
                      <ReferenceLine
                        y={goalLine}
                        stroke="hsl(var(--muted-foreground))"
                        strokeDasharray="4 4"
                        label={{
                          value: t('diary.weight.goal', 'Goal'),
                          position: 'insideBottom',
                          className: 'fill-muted-foreground text-[10px]',
                        }}
                      />
                    )}
                    <Tooltip
                      // The chart is short, so the tooltip may leave it.
                      allowEscapeViewBox={{ x: false, y: true }}
                      wrapperStyle={{ zIndex: 10 }}
                      content={({ active, payload }) => {
                        const point = payload?.[0]?.payload as
                          TrendPoint | undefined;
                        if (!active || !point) return null;
                        return (
                          <div className="rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md">
                            <div className="font-medium">
                              {formatDateInUserTimezone(point.date)}
                            </div>
                            {point.logged != null && (
                              <div>
                                {t('diary.weight.title', 'Weight')}:{' '}
                                {point.logged.toFixed(1)} {unit}
                              </div>
                            )}
                            <div className="text-muted-foreground">
                              {t('diary.weight.trend', 'Trend')}:{' '}
                              {point.trend.toFixed(1)} {unit}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="trend"
                      stroke="hsl(var(--primary))"
                      strokeWidth={2}
                      dot={({ key, cx, cy, index }) =>
                        marks.has(index ?? -1) ? (
                          <circle
                            key={key}
                            cx={cx}
                            cy={cy}
                            r={3}
                            fill="hsl(var(--primary))"
                          />
                        ) : (
                          <g key={key} />
                        )
                      }
                      label={({ x, y, index }) => {
                        const i = Number(index);
                        const side = marks.get(i);
                        const point = spark[i];
                        if (!side || !point) return <g key={i} />;
                        return (
                          <text
                            key={i}
                            x={Number(x)}
                            y={Number(y) + (side === 'below' ? 14 : -7)}
                            textAnchor={
                              i === 0
                                ? 'start'
                                : i === spark.length - 1
                                  ? 'end'
                                  : 'middle'
                            }
                            className="fill-muted-foreground text-[10px]"
                          >
                            {point.trend.toFixed(1)}
                          </text>
                        );
                      }}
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
                  {target ? showWeight(target) : '—'}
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
