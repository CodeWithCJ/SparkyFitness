import { useTranslation } from 'react-i18next';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import { usePreferences } from '@/contexts/PreferencesContext';
import type { LoggedBloodPressure } from '@/utils/bloodPressureReadings';
import { parseDateToTimestamp } from '@/utils/chartUtils';
import {
  dailyBloodPressure,
  type DoctorReportChange,
} from './doctorReportData';

interface DoctorReportChartProps {
  readings: LoggedBloodPressure[];
  changes: DoctorReportChange[];
  startDate: string;
  endDate: string;
  /** A fixed width for paper; without it the chart fills its container. */
  width?: number;
}

const HEIGHT = 260;
const AXIS = '#475569';
const SYSTOLIC = { stroke: '#b91c1c' };
const DIASTOLIC = { stroke: '#1d4ed8', strokeDasharray: '5 3' };

/** A day's place on the time axis. */
const at = (day: string): number => parseDateToTimestamp(day) ?? 0;

/**
 * Both numbers by day, with a numbered line for each medication change that matches the
 * timeline. Two lines told apart by dash as well as color, for a black and white printer.
 */
export const DoctorReportChart = ({
  readings,
  changes,
  startDate,
  endDate,
  width,
}: DoctorReportChartProps) => {
  const { t } = useTranslation();
  const { formatDateInUserTimezone } = usePreferences();
  const data = dailyBloodPressure(readings).map((day) => ({
    ...day,
    at: at(day.date),
  }));
  // One line a day, naming every change on it.
  const lines = new Map<string, number[]>();
  for (const change of changes) {
    lines.set(change.date, [...(lines.get(change.date) ?? []), change.number]);
  }

  const names = {
    systolic: t('bloodPressure.systolic', 'Systolic'),
    diastolic: t('bloodPressure.diastolic', 'Diastolic'),
  };
  // Drawn here, not by the chart: a print copy is hidden until it prints, so the chart
  // cannot measure a legend and would lay it over the dates.
  const legend = [
    { name: names.systolic, line: SYSTOLIC },
    { name: names.diastolic, line: DIASTOLIC },
  ];

  const chart = (
    <LineChart
      data={data}
      width={width}
      height={HEIGHT}
      margin={{ top: 20, right: 12, bottom: 0, left: 0 }}
    >
      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
      <XAxis
        dataKey="at"
        type="number"
        domain={[at(startDate), at(endDate)]}
        tickFormatter={(value: number) =>
          formatDateInUserTimezone(new Date(value), 'MMM dd')
        }
        minTickGap={32}
        stroke={AXIS}
        fontSize={11}
      />
      <YAxis
        domain={[
          (min: number) => Math.floor((min - 5) / 10) * 10,
          (max: number) => Math.ceil((max + 5) / 10) * 10,
        ]}
        allowDecimals={false}
        stroke={AXIS}
        fontSize={11}
        width={36}
      />
      {[...lines].map(([date, numbers]) => (
        <ReferenceLine
          key={date}
          x={at(date)}
          stroke={AXIS}
          strokeDasharray="4 3"
          label={{
            value: numbers.join(', '),
            position: 'top',
            fill: '#0f172a',
            fontSize: 11,
          }}
        />
      ))}
      <Line
        dataKey="systolic"
        name={names.systolic}
        {...SYSTOLIC}
        strokeWidth={1.5}
        dot={{ r: 1.5, strokeDasharray: 'none' }}
        isAnimationActive={false}
      />
      <Line
        dataKey="diastolic"
        name={names.diastolic}
        {...DIASTOLIC}
        strokeWidth={1.5}
        dot={{ r: 1.5, strokeDasharray: 'none' }}
        isAnimationActive={false}
      />
    </LineChart>
  );

  return (
    <figure className="break-inside-avoid space-y-1">
      {width === undefined ? (
        <ResponsiveContainer width="100%" height={HEIGHT}>
          {chart}
        </ResponsiveContainer>
      ) : (
        chart
      )}
      <div className="flex justify-center gap-4 text-xs">
        {legend.map(({ name, line }) => (
          <span key={name} className="flex items-center gap-1.5">
            <svg width="24" height="4" aria-hidden="true">
              <line x1="0" x2="24" y1="2" y2="2" strokeWidth="2" {...line} />
            </svg>
            {name}
          </span>
        ))}
      </div>
      <figcaption className="text-xs text-slate-600">
        {t('doctorReport.chartCaption', "Each day's average, mmHg.")}{' '}
        {changes.length > 0 &&
          t(
            'doctorReport.chartMarks',
            'A numbered line is a medication change, listed below by its number.'
          )}
      </figcaption>
    </figure>
  );
};
