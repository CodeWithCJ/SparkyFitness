import { useTranslation } from 'react-i18next';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import {
  HEART_RATE_ZONE_COLORS,
  type Zone2TrendResponse,
  type Zone2TrendWeek,
} from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { YearBoundaryLines } from '@/components/YearBoundaryLines';
import { dateAxisPoints } from '@/utils/yearBoundaryLines';

interface Zone2TrendCardProps {
  trend: Zone2TrendResponse;
  /** Formats a YYYY-MM-DD day for the chart's week labels. */
  formatWeekLabel: (weekStart: string) => string;
}

/**
 * The share of each week's running spent in heart rate zone 2. Shown only when
 * a run in the window could be measured.
 */
export const Zone2TrendCard = ({
  trend,
  formatWeekLabel,
}: Zone2TrendCardProps) => {
  const { t } = useTranslation();
  const latest = trend.weeks.filter((week) => week.runs > 0).at(-1);
  if (!latest || !trend.range) return null;

  const split = (week: Zone2TrendWeek) =>
    t(
      'exerciseAnalytics.cardio.zone2Trend.split',
      '{{inZone}}% in Zone 2, {{above}}% above, {{below}}% below',
      {
        inZone: week.inZonePercent,
        above: week.abovePercent,
        below: week.belowPercent,
      }
    );

  const renderTooltip = ({ active, payload }: TooltipContentProps) => {
    const week: Zone2TrendWeek | undefined = payload?.[0]?.payload;
    if (!active || !week || week.runs === 0) return null;
    return (
      <div className="rounded-md border bg-background p-2 text-xs">
        <p className="font-semibold">
          {formatWeekLabel(week.weekStart)}, {week.weekStart.slice(0, 4)}
        </p>
        <p>{split(week)}</p>
        <p className="text-muted-foreground">
          {t('exerciseAnalytics.cardio.zone2Trend.runs', {
            count: week.runs,
            defaultValue_one: '{{count}} run',
            defaultValue_other: '{{count}} runs',
          })}
        </p>
      </div>
    );
  };

  return (
    <Card className="shadow-sm border" data-testid="zone2-trend">
      <CardHeader>
        <CardTitle className="text-lg font-semibold">
          {t(
            'exerciseAnalytics.cardio.zone2Trend.title',
            'Running in Zone 2, last 12 weeks'
          )}
        </CardTitle>
        <p className="text-2xl font-bold">{latest.inZonePercent}%</p>
        <p className="text-xs text-muted-foreground">
          {t(
            'exerciseAnalytics.cardio.zone2Trend.latest',
            'Week of {{week}}: {{split}}',
            { week: formatWeekLabel(latest.weekStart), split: split(latest) }
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={trend.weeks}>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="hsl(var(--border))"
              />
              <YearBoundaryLines
                points={dateAxisPoints(trend.weeks.map((w) => w.weekStart))}
                mode="point"
              />
              <XAxis
                dataKey="weekStart"
                tickFormatter={(day) => formatWeekLabel(String(day))}
                tick={{ fontSize: 10 }}
                interval={1}
              />
              <YAxis
                width={36}
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tick={{ fontSize: 10 }}
                tickFormatter={(value) => `${value}%`}
              />
              <Tooltip
                content={renderTooltip}
                cursor={{ fill: 'hsl(var(--muted))' }}
              />
              <Bar
                dataKey="inZonePercent"
                fill={HEART_RATE_ZONE_COLORS[1]}
                radius={[4, 4, 0, 0]}
                maxBarSize={32}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'exerciseAnalytics.cardio.zone2Trend.note',
            'Running laps only, against your current Zone 2 ({{lower}} to {{upper}} bpm). Runs without labelled laps are left out.',
            { lower: trend.range.lowerBpm, upper: trend.range.upperBpm }
          )}
        </p>
      </CardContent>
    </Card>
  );
};
