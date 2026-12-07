import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import WeightWidgetCard from '@/pages/Diary/WeightWidgetCard';

let mockUnit = 'kg';
let mockRows: { entry_date: string; weight: number | null }[] = [];

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_k: string, d: string, o?: Record<string, string>) =>
      o ? d.replace('{{date}}', o['date'] ?? '') : d,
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
    weightTrendSmoothing: 'sma',
    weightTrendEmaAlpha: 0.1,
    convertWeight: (v: number, _f: string, to: string) =>
      to === 'lbs' ? v * 2.20462 : v,
  }),
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useRecentStandardMeasurements: () => ({ data: mockRows, isLoading: false }),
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
