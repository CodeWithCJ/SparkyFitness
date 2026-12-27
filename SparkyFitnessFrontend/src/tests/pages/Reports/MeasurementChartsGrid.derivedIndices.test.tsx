import type { ReactNode } from 'react';
import { renderHook, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useMeasurementChartWidgets } from '@/pages/Reports/MeasurementChartsGrid';
import type { CheckInMeasurementsResponse } from '@workspace/shared';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
let mockAlgorithm = 'U.S. Navy';
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    loggingLevel: 'ERROR',
    formatDateInUserTimezone: (day: unknown) => String(day),
    weightUnit: 'kg',
    measurementUnit: 'cm',
    energyUnit: 'kcal',
    convertWeight: (value: number) => value,
    convertMeasurement: (value: number) => value,
    convertEnergy: (value: number) => value,
    getEnergyUnitString: () => 'kcal',
    chartScaleMode: 'day',
    bodyFatAlgorithm: mockAlgorithm,
  }),
}));
jest.mock('@/components/ZoomableChart', () => ({
  __esModule: true,
  default: ({
    children,
  }: {
    children: (isMaximized: boolean, zoom: number) => ReactNode;
  }) => children(false, 1),
}));
// jsdom gives a chart no size, so Recharts would draw nothing: the chart prints
// its points and the reference line its value.
jest.mock('recharts', () => ({
  ...jest.requireActual('recharts'),
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  LineChart: ({ data, children }: { data: unknown; children: ReactNode }) => (
    <div>
      <output data-testid="points">{JSON.stringify(data)}</output>
      {children}
    </div>
  ),
  CartesianGrid: () => null,
  Line: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
  ReferenceLine: ({ y }: { y?: number }) => (
    <output data-testid="reference-line">{y}</output>
  ),
}));

const renderChart = (
  key: string,
  args: { dateOfBirth?: string; heightBeforeRangeCm?: number } = {}
) => {
  const { result } = renderHook(() =>
    useMeasurementChartWidgets({
      measurementData: [
        {
          entry_date: '2026-11-02',
          weight: 70,
          waist: 84,
          hips: 98,
          neck: 38,
        },
        { entry_date: '2026-11-09', steps: 5000 },
      ] as unknown as CheckInMeasurementsResponse[],
      gender: 'male',
      startDate: '2026-11-01',
      endDate: '2026-11-15',
      ...args,
    })
  );
  const widget = result.current.find((w) => w.key === key);
  if (!widget) throw new Error(`no ${key} widget`);
  render(<>{widget.render()}</>);
};
const points = (): {
  entry_date: string;
  bmi?: number;
  body_fat_estimate_percentage?: number;
}[] => JSON.parse(screen.getByTestId('points').textContent ?? '[]');

describe('derived index charts', () => {
  beforeEach(() => {
    mockAlgorithm = 'U.S. Navy';
  });

  it.each([
    ['U.S. Navy', 'Body Fat % (Navy estimate)', 16.2],
    // 1.2 x 22.857 + 0.23 x 36 - 16.2
    ['BMI Method', 'Body Fat % (BMI estimate)', 19.5],
  ])('estimates body fat with the %s and names it', (method, title, value) => {
    mockAlgorithm = method;
    renderChart('body_fat_estimate_percentage', {
      dateOfBirth: '1990-06-15',
      heightBeforeRangeCm: 175,
    });
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(points()[0]?.body_fat_estimate_percentage).toBe(value);
  });

  it('draws BMI from a height recorded before the range, leaving out days without one', () => {
    renderChart('bmi', { heightBeforeRangeCm: 175 });
    expect(points().map((p) => p.entry_date)).toEqual(['2026-11-02']);
    expect(points()[0]?.bmi).toBeCloseTo(70 / 1.75 ** 2, 6);
  });

  it('draws the waist-to-hip reference for an adult only', () => {
    renderChart('waist_to_hip_ratio', { dateOfBirth: '1990-06-15' });
    expect(screen.getByTestId('reference-line')).toHaveTextContent('0.9');
  });

  it('draws no waist-to-hip reference for a minor', () => {
    renderChart('waist_to_hip_ratio', { dateOfBirth: '2011-06-15' });
    expect(points()).toHaveLength(1);
    expect(screen.queryByTestId('reference-line')).not.toBeInTheDocument();
  });
});
