import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceArea,
} from 'recharts';
import { Wind } from 'lucide-react';
import { usePreferences } from '@/contexts/PreferencesContext';
import { YearBoundaryLines } from '@/components/YearBoundaryLines';
import { dateAxisPoints } from '@/utils/yearBoundaryLines';
import { getRespirationStatus } from '@/utils/reportUtil';
import { useIsMounted } from '@/hooks/useIsMounted';

interface RespirationDataPoint {
  date: string;
  average: number | null;
  lowest: number | null;
  highest: number | null;
}

interface SleepRespirationCardProps {
  data: RespirationDataPoint[];
}

const SleepRespirationCard = ({ data }: SleepRespirationCardProps) => {
  const { t } = useTranslation();
  const { formatDateInUserTimezone } = usePreferences();
  const isMounted = useIsMounted();

  // Process data
  const { chartData, stats, latestValue } = useMemo(() => {
    const validData = data
      .filter((d) => d.average !== null)
      .sort((a, b) => a.date.localeCompare(b.date));

    if (validData.length === 0) {
      return { chartData: [], stats: null, latestValue: null };
    }

    const chartData = validData.map((d) => ({
      date: d.date,
      avg: d.average,
      lowest: d.lowest,
      highest: d.highest,
    }));

    const avgValues = validData.map((d) => d.average!);
    const lowestValues = validData
      .filter((d) => d.lowest !== null)
      .map((d) => d.lowest!);

    const stats = {
      avg: Math.round(avgValues.reduce((a, b) => a + b, 0) / avgValues.length),
      lowest: lowestValues.length > 0 ? Math.min(...lowestValues) : null,
    };

    const latestValue = validData[validData.length - 1]?.average ?? null;

    return { chartData, stats, latestValue };
  }, [data]);

  if (chartData.length === 0 || !stats || latestValue === null) {
    return null;
  }

  if (!isMounted) {
    return (
      <Card className="w-full h-full">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center text-lg">
            <Wind className="w-5 h-5 mr-2" />
            {t('sleepHealth.respiration', 'Respiration')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-32 flex items-center justify-center bg-gray-50 dark:bg-gray-900 rounded-md">
            <span className="text-xs text-muted-foreground">
              {t('common.loading', 'Loading...')}
            </span>
          </div>
        </CardContent>
      </Card>
    );
  }

  const { statusKey, statusDefault, color } = getRespirationStatus(latestValue);
  const status = t(statusKey, statusDefault);

  return (
    <Card className="w-full h-full">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center text-lg">
          <Wind className="w-5 h-5 mr-2" />
          {t('sleepHealth.respiration', 'Respiration')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {/* Top: Value and stats */}
        <div className="flex items-center justify-center gap-6 mb-4">
          <div className="text-center">
            <p className="text-4xl font-bold" style={{ color }}>
              {Math.round(latestValue)}
            </p>
            <p className="text-xs text-muted-foreground">
              {t('reports.sleepRespirationCard.brpm', 'brpm')}
            </p>
            <p className="text-sm font-medium" style={{ color }}>
              {status}
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <div className="text-center">
              <p className="text-lg font-bold text-blue-500">{stats.avg}</p>
              <p className="text-xs text-muted-foreground">
                {t('sleepHealth.avgResp', 'Avg')}
              </p>
            </div>
            {stats.lowest !== null && (
              <div className="text-center">
                <p className="text-lg font-bold text-orange-500">
                  {stats.lowest}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('sleepHealth.lowestResp', 'Lowest')}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Chart */}
        <div className="h-32">
          <ResponsiveContainer
            width="100%"
            height="100%"
            minWidth={0}
            minHeight={0}
            debounce={100}
          >
            <ComposedChart data={chartData}>
              <YearBoundaryLines
                points={dateAxisPoints(chartData.map((d) => d.date))}
                mode="point"
              />
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="hsl(var(--border))"
              />
              <XAxis
                dataKey="date"
                tickFormatter={(date) =>
                  formatDateInUserTimezone(date, 'MMM dd, yyyy')
                }
                fontSize={10}
                tickLine={false}
                stroke="hsl(var(--muted-foreground))"
                tick={{ fill: 'hsl(var(--muted-foreground))' }}
              />
              <YAxis
                domain={[8, 24]}
                fontSize={10}
                tickLine={false}
                axisLine={false}
                stroke="hsl(var(--muted-foreground))"
                tick={{ fill: 'hsl(var(--muted-foreground))' }}
              />
              <Tooltip
                labelFormatter={(date) =>
                  formatDateInUserTimezone(String(date), 'MMM dd, yyyy')
                }
                contentStyle={{
                  backgroundColor: 'hsl(var(--background))',
                  border: '1px solid hsl(var(--border))',
                  borderRadius: '6px',
                  color: 'hsl(var(--foreground))',
                }}
                formatter={(
                  value:
                    string | number | ReadonlyArray<string | number> | undefined
                ) => [
                  `${Number((Array.isArray(value) ? value[0] : value) ?? 0)} brpm`,
                ]}
              />
              {/* Normal range reference area */}
              <ReferenceArea
                y1={12}
                y2={20}
                fill="hsl(var(--muted))"
                fillOpacity={0.3}
              />
              <Line
                type="monotone"
                dataKey="avg"
                stroke="#06b6d4"
                strokeWidth={2}
                dot={{ fill: '#06b6d4', strokeWidth: 2, r: 3 }}
                connectNulls
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        <div className="text-center mt-2 text-xs text-muted-foreground">
          {t('sleepHealth.normalRange', 'Normal: 12-20 brpm')}
        </div>
      </CardContent>
    </Card>
  );
};

export default SleepRespirationCard;
