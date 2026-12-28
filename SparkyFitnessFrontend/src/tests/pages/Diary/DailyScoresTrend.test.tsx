import type React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import DailyScoresTrend from '@/pages/Diary/DailyScoresTrend';
import { useDailyScoresRange } from '@/hooks/Reports/useReports';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ formatDate: (day: string) => day }),
}));

jest.mock('@/hooks/Reports/useReports', () => ({
  useDailyScoresRange: jest.fn(),
}));

jest.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  LineChart: ({
    data,
    children,
  }: {
    data: unknown;
    children: React.ReactNode;
  }) => (
    <div data-testid="line-chart" data-rows={JSON.stringify(data)}>
      {children}
    </div>
  ),
  Line: ({ connectNulls }: { connectNulls?: boolean }) => (
    <div data-testid="line" data-connect-nulls={String(connectNulls)} />
  ),
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

const mockRange = (days: unknown[]) =>
  jest.mocked(useDailyScoresRange).mockReturnValue({
    data: { start: '2026-11-01', end: '2026-11-03', days },
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useDailyScoresRange>);

const day = (
  date: string,
  recovery: number | null,
  strain: number | null,
  sleep: number | null
) => ({
  date,
  recovery: { score: recovery, status: recovery === null ? 'noData' : 'ok' },
  strain: { score: strain, status: strain === null ? 'noData' : 'ok' },
  sleep: { score: sleep, scoreSource: sleep === null ? null : 'sparky' },
});

describe('DailyScoresTrend', () => {
  it('plots the chosen score with gaps for days without one', () => {
    mockRange([
      day('2026-11-01', 70, 12.4, 80),
      day('2026-11-02', null, null, 75),
      day('2026-11-03', 82, 40, null),
    ]);
    render(<DailyScoresTrend tone="strain" end="2026-11-03" userId="u1" />);

    const rows = JSON.parse(
      screen.getByTestId('line-chart').getAttribute('data-rows') ?? '[]'
    );
    expect(rows).toEqual([
      { date: '2026-11-01', score: 12 },
      { date: '2026-11-02', score: null },
      { date: '2026-11-03', score: 40 },
    ]);
    expect(screen.getByTestId('line')).toHaveAttribute(
      'data-connect-nulls',
      'false'
    );
    expect(jest.mocked(useDailyScoresRange)).toHaveBeenLastCalledWith(
      '2026-11-03',
      7,
      'u1'
    );
  });

  it('asks for 30 days when picked', () => {
    mockRange([day('2026-11-03', 82, 40, 70)]);
    render(<DailyScoresTrend tone="sleep" end="2026-11-03" userId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    expect(jest.mocked(useDailyScoresRange)).toHaveBeenLastCalledWith(
      '2026-11-03',
      30,
      'u1'
    );
  });

  it('says so when the period has no scores', () => {
    mockRange([day('2026-11-03', null, null, null)]);
    render(<DailyScoresTrend tone="recovery" end="2026-11-03" userId="u1" />);
    expect(
      screen.getByText('No scores for this period yet.')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('line-chart')).not.toBeInTheDocument();
  });
});
