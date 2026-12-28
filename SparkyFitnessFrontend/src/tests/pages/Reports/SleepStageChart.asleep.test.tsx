import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import SleepStageChart from '@/pages/Reports/SleepStageChart';
import type { SleepChartData } from '@/types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: string | { defaultValue?: string }) =>
      typeof options === 'string' ? options : (options?.defaultValue ?? key),
  }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDateInUserTimezone: (date: string) => date,
    dateFormat: 'yyyy-MM-dd',
    timeFormat: '24h',
    timezone: 'UTC',
  }),
}));

jest.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));

jest.mock('@/hooks/useIsMounted', () => ({ useIsMounted: () => true }));

jest.mock('@/components/ZoomableChart', () => ({
  __esModule: true,
  default: ({ children }: { children: (max: boolean) => React.ReactNode }) =>
    children(false),
}));

const segment = (stage_type: string, start: string, end: string) => ({
  id: `${stage_type}-${start}`,
  entry_id: 'night',
  stage_type,
  start_time: start,
  end_time: end,
  duration_in_seconds:
    (new Date(end).getTime() - new Date(start).getTime()) / 1000,
});

const chart = (segments: ReturnType<typeof segment>[]) =>
  ({ date: '2026-10-24', segments }) as unknown as SleepChartData;

describe('SleepStageChart, asleep stage unspecified (#4126)', () => {
  it('adds an Asleep (unspecified) row for a night that has unstaged sleep', () => {
    render(
      <SleepStageChart
        sleepChartData={chart([
          segment('asleep', '2026-10-23T23:00:00Z', '2026-10-24T05:00:00Z'),
          segment('deep', '2026-10-24T05:00:00Z', '2026-10-24T06:00:00Z'),
        ])}
      />
    );
    // Row label in the chart, and the legend entry with its time.
    expect(screen.getAllByText(/Asleep \(unspecified\)/).length).toBe(2);
    expect(screen.getByText('6h 0m')).toBeInTheDocument();
  });

  it('widens the room left of the chart so the long row name fits', () => {
    const { container } = render(
      <SleepStageChart
        sleepChartData={chart([
          segment('asleep', '2026-10-23T23:00:00Z', '2026-10-24T07:00:00Z'),
        ])}
      />
    );
    const left = Number(
      container.querySelector('svg')?.getAttribute('viewBox')?.split(' ')[0]
    );
    expect(left).toBeLessThanOrEqual(-140);
  });

  it('keeps the four usual rows for a staged night', () => {
    const { container } = render(
      <SleepStageChart
        sleepChartData={chart([
          segment('light', '2026-10-23T23:00:00Z', '2026-10-24T05:00:00Z'),
          segment('deep', '2026-10-24T05:00:00Z', '2026-10-24T06:00:00Z'),
        ])}
      />
    );
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe(
      '-60 0 880 240'
    );
    expect(screen.queryByText(/Asleep \(unspecified\)/)).toBeNull();
    for (const label of ['Awake', 'REM', 'Deep']) {
      expect(screen.getAllByText(new RegExp(label)).length).toBeGreaterThan(0);
    }
  });
});

describe('SleepStageChart, restlessness', () => {
  const night = [
    segment('light', '2026-10-23T23:00:00Z', '2026-10-24T05:00:00Z'),
    segment('deep', '2026-10-24T05:00:00Z', '2026-10-24T06:00:00Z'),
  ];

  it('draws restless spans in their own row without changing stage totals', () => {
    render(
      <SleepStageChart
        sleepChartData={{
          ...chart(night),
          restless: [
            { t: '2026-10-24T01:00:00Z', end: '2026-10-24T01:02:00Z' },
            { t: '2026-10-24T03:00:00Z', end: '2026-10-24T03:01:00Z' },
          ],
        }}
      />
    );
    expect(screen.getAllByText(/Restlessness/).length).toBe(2);
    expect(screen.getByText('0h 3m')).toBeInTheDocument();
    expect(screen.getByText('6h 0m')).toBeInTheDocument();
  });

  it('ignores spans that do not end after they start', () => {
    const invalid = [
      { t: '2026-10-24T02:00:00Z', end: '2026-10-24T02:00:00Z' },
      { t: '2026-10-24T02:05:00Z', end: '2026-10-24T02:00:00Z' },
      { t: 'not a date', end: '2026-10-24T02:00:00Z' },
    ];
    const { container, rerender } = render(
      <SleepStageChart
        sleepChartData={{
          ...chart(night),
          restless: [
            { t: '2026-10-24T01:00:00Z', end: '2026-10-24T01:02:00Z' },
            ...invalid,
          ],
        }}
      />
    );
    expect(screen.getByText('0h 2m')).toBeInTheDocument();
    expect(container.querySelectorAll('rect[fill="#FBBF24"]').length).toBe(1);

    rerender(
      <SleepStageChart
        sleepChartData={{ ...chart(night), restless: invalid }}
      />
    );
    expect(screen.queryByText(/Restlessness/)).toBeNull();
  });

  it('keeps only the part of a span inside the stage window', () => {
    const { container } = render(
      <SleepStageChart
        sleepChartData={{
          ...chart(night),
          restless: [
            // Outside the edited night, then half inside it.
            { t: '2026-10-23T22:00:00Z', end: '2026-10-23T22:05:00Z' },
            { t: '2026-10-23T22:58:00Z', end: '2026-10-23T23:02:00Z' },
          ],
        }}
      />
    );
    const bars = container.querySelectorAll('rect[fill="#FBBF24"]');
    expect(bars.length).toBe(1);
    expect(bars[0]?.getAttribute('x')).toBe('0');
    expect(screen.getByText('0h 2m')).toBeInTheDocument();
  });

  it('has no Restlessness row for a night without any', () => {
    render(<SleepStageChart sleepChartData={chart(night)} />);
    expect(screen.queryByText(/Restlessness/)).toBeNull();
  });
});
