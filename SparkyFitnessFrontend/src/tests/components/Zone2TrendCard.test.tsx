import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { Zone2TrendResponse } from '@workspace/shared';
import { Zone2TrendCard } from '@/components/ExerciseCharts/Zone2TrendCard';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValue: string, options?: Record<string, string>) =>
      Object.entries(options ?? {}).reduce(
        (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
        defaultValue
      ),
  }),
}));
// Recharts needs a laid-out container; the card's own figures are the point.
jest.mock('recharts', () => {
  const Box = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  return {
    ResponsiveContainer: Box,
    BarChart: ({ data }: { data: unknown[] }) => (
      <div data-testid="weekly-bars" data-weeks={data.length} />
    ),
    Bar: Box,
    CartesianGrid: Box,
    XAxis: Box,
    YAxis: Box,
    Tooltip: Box,
  };
});

const none = { inZonePercent: null, abovePercent: null, belowPercent: null };
const trend: Zone2TrendResponse = {
  range: { lowerBpm: 114, upperBpm: 132 },
  weeks: [
    { weekStart: '2026-04-06', runs: 0, ...none },
    {
      weekStart: '2026-04-13',
      runs: 2,
      inZonePercent: 60,
      abovePercent: 30,
      belowPercent: 10,
    },
    { weekStart: '2026-04-20', runs: 0, ...none },
  ],
};

describe('Zone2TrendCard', () => {
  it('leads with the latest week that has a run', () => {
    render(<Zone2TrendCard trend={trend} formatWeekLabel={(day) => day} />);
    expect(screen.getByText('60%')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Week of 2026-04-13: 60% in Zone 2, 30% above, 10% below'
      )
    ).toBeInTheDocument();
    expect(screen.getByTestId('weekly-bars')).toHaveAttribute(
      'data-weeks',
      '3'
    );
    expect(screen.getByText(/114 to 132 bpm/)).toBeInTheDocument();
  });

  it('shows nothing without a measured run', () => {
    const { container } = render(
      <Zone2TrendCard
        trend={{ ...trend, weeks: trend.weeks.slice(0, 1) }}
        formatWeekLabel={(day) => day}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
