import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import WeightWidgetCard from '@/pages/Diary/WeightWidgetCard';

let mockUnit = 'kg';
let mockRows: { entry_date: string; weight: number | null }[] = [];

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
    weightTrendSmoothing: 'sma',
    weightTrendEmaAlpha: 0.1,
    convertWeight: (v: number, _f: string, to: string) =>
      to === 'lbs' ? v * 2.20462 : v,
  }),
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useRecentStandardMeasurements: () => ({ data: mockRows, isLoading: false }),
}));
let mockMostRecent: { weight: number } | null = null;
jest.mock('@/hooks/Diary/useDailyProgress', () => ({
  useMostRecentWeightQuery: () => ({
    data: mockMostRecent,
    isLoading: false,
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
