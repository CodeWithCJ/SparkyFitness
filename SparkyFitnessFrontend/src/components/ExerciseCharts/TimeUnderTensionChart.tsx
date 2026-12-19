import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import ZoomableChart from '@/components/ZoomableChart';
import { YearBoundaryLines } from '@/components/YearBoundaryLines';
import {
  labeledDateAxisPoints,
  withoutYearSuffix,
} from '@/utils/yearBoundaryLines';

interface TimeUnderTensionChartProps {
  data: { date: string; entry_date: string; timeUnderTension: number }[];
  exerciseName: string;
}

export const TimeUnderTensionChart = ({
  data,
  exerciseName,
}: TimeUnderTensionChartProps) => {
  const { t } = useTranslation();
  const chartData = data.map((row, index) => ({
    ...row,
    axisKey: `point-${index}`,
  }));
  const datesByKey = new Map(chartData.map((row) => [row.axisKey, row.date]));

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {t(
            'exerciseReportsDashboard.timeUnderTensionTrend',
            `Time Under Tension Trend - ${exerciseName}`,
            { exerciseName }
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ZoomableChart
          title={t(
            'exerciseReportsDashboard.timeUnderTensionTrendTitle',
            'Time Under Tension Trend'
          )}
        >
          {(isMaximized, zoomLevel) => (
            <ResponsiveContainer
              width={isMaximized ? `${100 * zoomLevel}%` : '100%'}
              height={isMaximized ? '100%' : 300}
              minWidth={0}
              minHeight={0}
              debounce={100}
            >
              <BarChart
                data={chartData}
                margin={{ top: 20, right: 30, bottom: 20, left: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" />
                <YearBoundaryLines
                  points={labeledDateAxisPoints(
                    chartData.map((row) => ({
                      date: row.entry_date,
                      label: row.axisKey,
                    }))
                  )}
                  mode="point"
                />
                <XAxis
                  dataKey="axisKey"
                  tickFormatter={(key: string) =>
                    withoutYearSuffix(datesByKey.get(key) ?? '')
                  }
                />
                <YAxis
                  label={{
                    value: t(
                      'exerciseReportsDashboard.timeUnderTensionMin',
                      'Time Under Tension (min)'
                    ),
                    angle: -90,
                    position: 'insideLeft',
                    offset: 10,
                    style: { textAnchor: 'middle' },
                  }}
                />
                <Tooltip
                  contentStyle={{ backgroundColor: 'hsl(var(--background))' }}
                  labelFormatter={(key) => datesByKey.get(String(key)) ?? ''}
                />
                <Legend />
                <Bar
                  dataKey="timeUnderTension"
                  fill="#d0ed57"
                  name={exerciseName}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ZoomableChart>
      </CardContent>
    </Card>
  );
};
