import { useMemo } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePreferences } from '@/contexts/PreferencesContext';
import { formatWeight } from '@/utils/numberFormatting';
import { axisLabelText } from '@/utils/chartUtils';
import { YearBoundaryLines } from '@/components/YearBoundaryLines';
import { dateAxisPoints } from '@/utils/yearBoundaryLines';

import { useTranslation } from 'react-i18next';
interface PrData {
  date: string;
  oneRM: number | null;
  maxWeight: number;
  maxReps: number;
}

interface PrProgressionChartProps {
  prProgressionData: PrData[];
}

export const PrProgressionChart = ({
  prProgressionData,
}: PrProgressionChartProps) => {
  const { t } = useTranslation();
  const { weightUnit, formatDateInUserTimezone } = usePreferences();

  const sortedData = useMemo(() => {
    return [...prProgressionData].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
  }, [prProgressionData]);

  if (prProgressionData.length === 0) {
    return (
      <Card>
        <CardContent className="h-[300px] flex items-center justify-center text-muted-foreground">
          {t(
            'reports.prProgressionChart.noPRDataAvailableFor',
            'No PR data available for this period.'
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {t('reports.prProgressionChart.prProgression', 'PR Progression')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-[300px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={sortedData}>
              <CartesianGrid strokeDasharray="3 3" />
              <YearBoundaryLines
                points={dateAxisPoints(sortedData.map((d) => d.date))}
                mode="point"
              />
              <XAxis
                dataKey="date"
                tickFormatter={(date) =>
                  formatDateInUserTimezone(date, 'MMM dd')
                }
                minTickGap={30}
              />
              <YAxis
                tickFormatter={(value) => formatWeight(value, weightUnit)}
              />
              <Tooltip
                labelFormatter={(label) =>
                  formatDateInUserTimezone(axisLabelText(label), 'MMM dd, yyyy')
                }
                formatter={(
                  value:
                    | string
                    | number
                    | ReadonlyArray<string | number>
                    | undefined,
                  name: string | number | undefined
                ) => {
                  const numValue = Number(
                    Array.isArray(value) ? value[0] : value
                  );
                  return [
                    formatWeight(numValue, weightUnit),
                    String(name) === 'oneRM' ? 'Est. 1RM' : 'Max Weight',
                  ];
                }}
              />
              <Legend />
              <Line
                type="monotone"
                dataKey="oneRM"
                name="oneRM"
                stroke="#10b981"
                strokeWidth={2}
                dot={{ r: 4 }}
                activeDot={{ r: 6 }}
              />
              <Line
                type="monotone"
                dataKey="maxWeight"
                name="maxWeight"
                stroke="#3b82f6"
                strokeWidth={2}
                dot={{ r: 4 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
};
