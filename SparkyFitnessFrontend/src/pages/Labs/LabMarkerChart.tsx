import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTranslation } from 'react-i18next';
import type { LabHistoryPoint } from '@workspace/shared';
import { labNumber } from './labFormat';

interface LabMarkerChartProps {
  points: LabHistoryPoint[];
  unit: string;
  low: number | null;
  high: number | null;
}

interface DotProps {
  cx?: number;
  cy?: number;
  payload?: LabHistoryPoint;
}

/**
 * A point drawn by its fasting state, by shape as well as fill so it does not
 * rely on colour: fasting is a filled circle, not fasting a hollow circle,
 * and not recorded a small dot.
 */
const FastingDot = ({ cx, cy, payload }: DotProps) => {
  if (cx == null || cy == null) return null;
  const fasting = payload?.fasting ?? null;
  if (fasting === null) {
    return <circle cx={cx} cy={cy} r={2.5} fill="hsl(var(--primary))" />;
  }
  return (
    <circle
      cx={cx}
      cy={cy}
      r={4.5}
      strokeWidth={2}
      stroke="hsl(var(--primary))"
      fill={fasting ? 'hsl(var(--primary))' : 'hsl(var(--background))'}
      data-fasting={fasting ? 'yes' : 'no'}
    />
  );
};

/** A marker's results over time, with the reference range as a shaded band. */
const LabMarkerChart = ({ points, unit, low, high }: LabMarkerChartProps) => {
  const { t } = useTranslation();
  const showsFasting = points.some((p) => p.fasting !== null);

  if (points.length === 0) {
    return (
      <p className="text-sm text-muted-foreground py-8 text-center">
        {t('labs.chartEmpty', 'No results yet')}
      </p>
    );
  }

  return (
    <div className="w-full" data-testid="lab-marker-chart">
      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="day" tick={{ fontSize: 12 }} />
            <YAxis
              tick={{ fontSize: 12 }}
              domain={['auto', 'auto']}
              tickFormatter={labNumber}
            />
            {(low !== null || high !== null) && (
              // A missing y1 is drawn from the top of the plot and a missing y2
              // to the bottom, so the upper limit goes first: "<= 200" then
              // shades below 200, and ">= 40" above 40.
              <ReferenceArea
                y1={high ?? undefined}
                y2={low ?? undefined}
                fill="currentColor"
                fillOpacity={0.08}
                ifOverflow="extendDomain"
              />
            )}
            <Tooltip
              contentStyle={{
                backgroundColor: 'hsl(var(--background))',
                borderColor: 'hsl(var(--border))',
                color: 'hsl(var(--foreground))',
              }}
              labelStyle={{ color: 'hsl(var(--foreground))' }}
              itemStyle={{ color: 'hsl(var(--foreground))' }}
              formatter={(value, _name, item) => {
                const fasting = (item?.payload as LabHistoryPoint | undefined)
                  ?.fasting;
                const text = unit
                  ? `${labNumber(Number(value))} ${unit}`
                  : labNumber(Number(value));
                return [
                  fasting == null
                    ? text
                    : `${text} · ${
                        fasting
                          ? t('labs.fasting.yes', 'Fasting')
                          : t('labs.fasting.no', 'Not fasting')
                      }`,
                  t('labs.value', 'Result'),
                ];
              }}
            />
            <Line
              type="monotone"
              dataKey="value"
              stroke="hsl(var(--primary))"
              strokeWidth={2}
              dot={<FastingDot />}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      {showsFasting && (
        <div className="mt-1 flex flex-wrap justify-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <svg width="10" height="10" aria-hidden="true">
              <circle cx="5" cy="5" r="4" fill="hsl(var(--primary))" />
            </svg>
            {t('labs.fasting.yes', 'Fasting')}
          </span>
          <span className="flex items-center gap-1">
            <svg width="10" height="10" aria-hidden="true">
              <circle
                cx="5"
                cy="5"
                r="3.5"
                fill="hsl(var(--background))"
                stroke="hsl(var(--primary))"
                strokeWidth="1.5"
              />
            </svg>
            {t('labs.fasting.no', 'Not fasting')}
          </span>
          <span className="flex items-center gap-1">
            <svg width="10" height="10" aria-hidden="true">
              <circle cx="5" cy="5" r="2" fill="hsl(var(--primary))" />
            </svg>
            {t('labs.fasting.unknown', 'Not recorded')}
          </span>
        </div>
      )}
    </div>
  );
};

export default LabMarkerChart;
