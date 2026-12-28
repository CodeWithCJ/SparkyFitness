import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { addDays, computeDailyWeightTrend } from '@workspace/shared';
import WeightWidgetCard from '@/pages/Diary/WeightWidgetCard';
import { formatWeight } from '@/utils/numberFormatting';

let mockUnit = 'kg';
let mockSmoothing: 'sma' | 'ema' = 'sma';
let mockRowsError = false;
let mockRows: { entry_date: string; weight: number | null }[] | undefined = [];

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_k: string, d: string, o?: Record<string, string | number>) =>
      d.replace(/\{\{(\w+)\}\}/g, (_m, name: string) =>
        String(o?.[name] ?? '')
      ),
  }),
}));
jest.mock('recharts', () => ({
  Line: () => null,
  LineChart: () => null,
  ReferenceLine: () => null,
  Tooltip: () => null,
  YAxis: () => null,
  ResponsiveContainer: () => null,
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u' } }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    weightUnit: mockUnit,
    timezone: 'UTC',
    formatDateInUserTimezone: (d: string) => d,
    weightTrendSmoothing: mockSmoothing,
    weightTrendEmaAlpha: 0.1,
    convertWeight: (v: number, _f: string, to: string) =>
      to === 'lbs' ? v * 2.20462 : v,
  }),
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useRecentStandardMeasurements: () => ({
    data: mockRows,
    isLoading: false,
    isError: mockRowsError,
    dataUpdatedAt: 1,
  }),
}));
let mockMostRecent: { weight: number } | null = null;
let mockRecentError = false;
let mockRecentReadAt = 2;
jest.mock('@/hooks/Diary/useDailyProgress', () => ({
  useMostRecentWeightQuery: () => ({
    data: mockMostRecent,
    isLoading: false,
    isError: mockRecentError,
    dataUpdatedAt: mockRecentReadAt,
  }),
}));
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({ data: { target_weight: 70 } }),
}));

const day = (back: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
};

beforeEach(() => {
  mockUnit = 'kg';
  mockRows = [];
  mockMostRecent = null;
  mockSmoothing = 'sma';
  mockRowsError = false;
  mockRecentError = false;
  mockRecentReadAt = 2;
});

it('shows an empty state with no weigh-ins', () => {
  render(<WeightWidgetCard />);
  expect(screen.getByText(/No weight logged yet/)).toBeInTheDocument();
});

it('shows the latest weight and goal in the preferred unit', () => {
  mockRows = [
    { entry_date: day(20), weight: 80 },
    { entry_date: day(10), weight: 79 },
    { entry_date: day(0), weight: 78 },
  ];
  render(<WeightWidgetCard />);
  expect(screen.getByTestId('weight-now')).toHaveTextContent('78.0 kg');
  expect(screen.getByTestId('weight-goal')).toHaveTextContent('70.0 kg');
});

it('converts to pounds for display', () => {
  mockUnit = 'lbs';
  mockRows = [{ entry_date: day(0), weight: 100 }];
  render(<WeightWidgetCard />);
  expect(screen.getByTestId('weight-now')).toHaveTextContent('220.5 lbs');
});

it('shows an older weigh-in outside the loaded window instead of the empty message', () => {
  mockMostRecent = { weight: 82 };
  render(<WeightWidgetCard />);
  expect(screen.getByTestId('weight-now')).toHaveTextContent('82.0 kg');
  expect(screen.getByText(/Logged more than 60 days ago/)).toBeInTheDocument();
  expect(screen.getByTestId('weight-change-7')).toHaveTextContent('—');
});

it('changes cover exactly the days asked, from the latest weigh-in', () => {
  mockRows = [
    { entry_date: day(7), weight: 80 },
    { entry_date: day(0), weight: 79 },
  ];
  render(<WeightWidgetCard />);
  expect(screen.getByTestId('weight-change-7')).toHaveTextContent(
    /^-0\.\d kg$/
  );
  // History does not reach back 30 days.
  expect(screen.getByTestId('weight-change-30')).toHaveTextContent('—');
});

it.each(['sma', 'ema'] as const)(
  'shows the 7 and 30 day changes of the %s trend',
  (smoothing) => {
    mockSmoothing = smoothing;
    mockRows = [
      { entry_date: day(31), weight: 84 },
      { entry_date: day(20), weight: 83 },
      { entry_date: day(7), weight: 81 },
      { entry_date: day(0), weight: 79 },
    ];
    const daily = computeDailyWeightTrend(
      mockRows!.map((r) => ({
        date: r.entry_date,
        weight: r.weight as number,
      })),
      { method: smoothing, alpha: 0.1 }
    );
    const last = daily[daily.length - 1]!;
    const at = (n: number) =>
      daily.find((p) => p.date === addDays(last.date, -n))!.trend;
    const text = (change: number) =>
      `${change > 0 ? '+' : ''}${change.toFixed(1)} kg`;

    render(<WeightWidgetCard />);
    expect(screen.getByTestId('weight-change-7')).toHaveTextContent(
      text(last.trend - at(7))
    );
    expect(screen.getByTestId('weight-change-30')).toHaveTextContent(
      text(last.trend - at(30))
    );
  }
);

it('claims nothing about the age when the history could not be read', () => {
  mockRows = undefined;
  mockMostRecent = { weight: 82 };
  render(<WeightWidgetCard />);
  expect(screen.getByTestId('weight-now')).toHaveTextContent('82.0 kg');
  expect(screen.queryByText(/Logged more than/)).not.toBeInTheDocument();
});

it('claims nothing about the age after a failed refresh of an empty history', () => {
  mockRows = [];
  mockRowsError = true;
  mockMostRecent = { weight: 82 };
  render(<WeightWidgetCard />);
  expect(screen.queryByText(/Logged more than/)).not.toBeInTheDocument();
});

it('shows the newest weigh-in, not a cached one, after a failed refresh', () => {
  mockRows = [{ entry_date: day(0), weight: 80 }];
  mockRowsError = true;
  mockMostRecent = { weight: 79 };
  render(<WeightWidgetCard />);
  expect(screen.getByTestId('weight-now')).toHaveTextContent('79.0 kg');
  // The cached date belongs to the old weight, so none is shown.
  expect(screen.queryByText(/Logged/)).not.toBeInTheDocument();
});

it('shows stones and pounds for the latest weight and goal', () => {
  mockUnit = 'st_lbs';
  mockRows = [{ entry_date: day(0), weight: 80 }];
  render(<WeightWidgetCard />);
  expect(screen.getByTestId('weight-now')).toHaveTextContent(
    formatWeight(80, 'st_lbs')
  );
  expect(screen.getByTestId('weight-goal')).toHaveTextContent(
    formatWeight(70, 'st_lbs')
  );
});

it('keeps the cached history when both refreshes fail', () => {
  mockRows = [{ entry_date: day(0), weight: 79 }];
  mockMostRecent = { weight: 80 };
  mockRowsError = true;
  mockRecentError = true;
  render(<WeightWidgetCard />);
  expect(screen.getByTestId('weight-now')).toHaveTextContent('79.0 kg');
});

it('does not claim there is no weight when the reads failed', () => {
  mockRows = undefined;
  mockRowsError = true;
  mockRecentError = true;
  render(<WeightWidgetCard />);
  expect(screen.getByText(/could not be loaded/)).toBeInTheDocument();
  expect(screen.queryByText(/No weight logged yet/)).not.toBeInTheDocument();
});

it('keeps a history read after the latest weight when its refresh fails', () => {
  mockRows = [{ entry_date: day(0), weight: 79 }];
  mockRowsError = true;
  mockMostRecent = { weight: 80 };
  mockRecentReadAt = 0;
  render(<WeightWidgetCard />);
  expect(screen.getByTestId('weight-now')).toHaveTextContent('79.0 kg');
});
