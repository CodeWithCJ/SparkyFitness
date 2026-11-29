import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren, ReactNode } from 'react';
import {
  PreferencesProvider,
  usePreferences,
} from '@/contexts/PreferencesContext';
import { TimeUnderTensionChart } from '@/components/ExerciseCharts/TimeUnderTensionChart';
import { FastingReport } from '@/pages/Reports/FastingReport';
import StressChart from '@/pages/Reports/StressChart';
import type { FastingLog } from '@/types/fasting';

const mockUser = { id: 'owner' };
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser, loading: false }),
}));
jest.mock('@/hooks/Settings/usePreferences', () => ({
  preferencesOptions: {
    user: () => ({ queryKey: ['user'] }),
    nutrients: () => ({ queryKey: ['nutrients'] }),
  },
  useUpdatePreferencesMutation: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/hooks/Settings/useWaterContainers', () => ({
  useCreateWaterContainerMutation: () => ({ mutateAsync: jest.fn() }),
  useSetPrimaryWaterContainerMutation: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('recharts', () => {
  const actual = jest.requireActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children?: ReactNode }) => (
      <actual.ResponsiveContainer width={800} height={300}>
        {children}
      </actual.ResponsiveContainer>
    ),
  };
});

function ReadyPreferences({
  children,
  expectedTimeFormat,
}: PropsWithChildren<{ expectedTimeFormat: string }>) {
  const { timezone, timeFormat } = usePreferences();
  if (timezone !== 'America/Los_Angeles' || timeFormat !== expectedTimeFormat) {
    return null;
  }
  return <>{children}</>;
}

function renderWithPreferences(children: ReactNode, timeFormat = 'HH:mm') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  jest.spyOn(client, 'fetchQuery').mockImplementation(async (options) =>
    options.queryKey[0] === 'user'
      ? {
          timezone: 'America/Los_Angeles',
          time_format: timeFormat,
          date_format: 'yyyy-MM-dd',
          default_weight_unit: 'kg',
          default_measurement_unit: 'cm',
          default_distance_unit: 'km',
        }
      : []
  );
  return render(
    <QueryClientProvider client={client}>
      <PreferencesProvider>
        <ReadyPreferences expectedTimeFormat={timeFormat}>
          {children}
        </ReadyPreferences>
      </PreferencesProvider>
    </QueryClientProvider>
  );
}

function barCenters(chart: Element) {
  return Array.from(chart.querySelectorAll('.recharts-bar-rectangle path')).map(
    (bar) =>
      Number(bar.getAttribute('x')) + Number(bar.getAttribute('width')) / 2
  );
}

function markerX(chart: Element) {
  const marker = chart.querySelector('g[aria-hidden="true"] line');
  expect(marker).not.toBeNull();
  return Number(marker?.getAttribute('x1'));
}

function hoverAt(chart: Element, x: number) {
  const wrapper = chart.querySelector('.recharts-wrapper');
  expect(wrapper).not.toBeNull();
  if (wrapper) {
    fireEvent.mouseMove(wrapper, { clientX: x, clientY: 100 });
  }
}

const fast = (id: string, start: string, duration: number): FastingLog => ({
  id,
  user_id: 'owner',
  start_time: start,
  end_time: null,
  target_end_time: null,
  duration_minutes: duration,
  fasting_type: 'custom',
  status: 'COMPLETED',
});

test('keeps same-day workouts separate and places the year marker between their dates', async () => {
  const { container } = renderWithPreferences(
    <TimeUnderTensionChart
      exerciseName="Squat"
      data={[
        { date: 'Dec 30, 2025', entry_date: '2025-12-30', timeUnderTension: 1 },
        { date: 'Dec 30, 2025', entry_date: '2025-12-30', timeUnderTension: 2 },
        { date: 'Jan 03, 2026', entry_date: '2026-01-03', timeUnderTension: 3 },
        { date: 'Jan 03, 2026', entry_date: '2026-01-03', timeUnderTension: 4 },
      ]}
    />
  );
  await waitFor(() => {
    expect(
      container.querySelectorAll('.recharts-bar-rectangle path')
    ).toHaveLength(4);
  });
  const centers = barCenters(container);
  expect(markerX(container)).toBeCloseTo((centers[1]! + centers[2]!) / 2);
  expect(container.textContent).toContain('Dec 30');
  expect(container.textContent).not.toContain('point-');
  hoverAt(container, centers[1]!);
  await waitFor(() => {
    expect(
      container.querySelector('.recharts-tooltip-label')?.textContent
    ).toBe('Dec 30, 2025');
  });
});

test('orders fasting daily bars and aggregates multiple fasts without moving the year marker', async () => {
  const { findByText } = renderWithPreferences(
    <FastingReport
      fastingData={[
        fast('new', '2026-01-03T12:00:00Z', 180),
        fast('old-a', '2025-12-30T12:00:00Z', 60),
        fast('old-b', '2025-12-30T14:00:00Z', 120),
      ]}
    />
  );
  const chart = (await findByText('Daily Fasting Duration')).closest(
    '.rounded-lg.border'
  );
  expect(chart).not.toBeNull();
  if (!chart) {
    return;
  }
  await waitFor(() => {
    expect(chart.querySelectorAll('.recharts-bar-rectangle path')).toHaveLength(
      2
    );
  });
  const centers = barCenters(chart);
  expect(markerX(chart)).toBeCloseTo((centers[0]! + centers[1]!) / 2);
  hoverAt(chart, centers[0]!);
  await waitFor(() => {
    expect(chart.querySelector('.recharts-tooltip-label')?.textContent).toBe(
      'Dec 30, 2025'
    );
    expect(within(chart as HTMLElement).getByText(/3h 0m/)).toBeTruthy();
  });
  hoverAt(chart, centers[1]!);
  await waitFor(() => {
    expect(chart.querySelector('.recharts-tooltip-label')?.textContent).toBe(
      'Jan 03, 2026'
    );
  });
});

test('honors the 12-hour time preference for stress instants', async () => {
  const { container } = renderWithPreferences(
    <StressChart
      title="Stress"
      data={[{ time: '2026-01-01T00:00:00Z', stress_level: 20 }]}
    />,
    'h:mm a'
  );
  await waitFor(() => {
    expect(
      container.querySelectorAll('.recharts-bar-rectangle path')
    ).toHaveLength(1);
  });
  hoverAt(container, barCenters(container)[0]!);
  await waitFor(() => {
    expect(
      container.querySelector('.recharts-tooltip-label')?.textContent
    ).toBe('Dec 31, 2025 4:00 pm');
  });
});

test('formats stress readings as instants on both sides of a local year boundary', async () => {
  const { container } = renderWithPreferences(
    <StressChart
      title="Stress"
      data={[
        { time: '2026-01-01T00:00:00Z', stress_level: 20 },
        { time: '2026-01-01T16:00:00Z', stress_level: 30 },
      ]}
    />
  );
  await waitFor(() => {
    expect(
      container.querySelectorAll('.recharts-bar-rectangle path')
    ).toHaveLength(2);
  });
  const centers = barCenters(container);
  expect(markerX(container)).toBeCloseTo((centers[0]! + centers[1]!) / 2);
  expect(container.textContent).toContain('Dec 31 16:00');
  expect(container.textContent).toContain('Jan 01 08:00');
  hoverAt(container, centers[0]!);
  await waitFor(() => {
    expect(
      container.querySelector('.recharts-tooltip-label')?.textContent
    ).toBe('Dec 31, 2025 16:00');
  });
});
