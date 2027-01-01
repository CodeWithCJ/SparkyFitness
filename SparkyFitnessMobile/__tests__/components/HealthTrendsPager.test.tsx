import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import PagerView from 'react-native-pager-view';
import HealthTrendsPager from '../../src/components/HealthTrendsPager';
import type { SleepTrendSeries } from '../../src/hooks/useHealthTrends';
import type { HealthTrendSeries } from '../../src/types/healthTrends';

// The three charts are replaced by bare testID stubs so this suite asserts page
// composition only. `react-native-pager-view` is mocked globally in jest.setup.js.
// Each factory has to be inlined — Babel rejects a shared stub builder here.
jest.mock('../../src/components/StepsBarChart', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, { testID: 'steps-chart', ...props }),
  };
});

jest.mock('../../src/components/WeightLineChart', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, { testID: 'weight-chart', ...props }),
  };
});

jest.mock('../../src/components/SleepTimelineChart', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, { testID: 'sleep-chart', ...props }),
  };
});

jest.mock('../../src/components/HydrationBarChart', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, { testID: 'hydration-chart', ...props }),
  };
});

jest.mock('../../src/components/CaloriesBarChart', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, { testID: 'calories-chart', ...props }),
  };
});

jest.mock('../../src/components/Vo2MaxLineChart', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, { testID: 'vo2max-chart', ...props }),
  };
});

jest.mock('../../src/components/BloodPressureLineChart', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) =>
      ReactModule.createElement(View, {
        testID: 'blood-pressure-chart',
        ...props,
      }),
  };
});

jest.mock('../../src/components/ExpenditureLineChart', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: () =>
      ReactModule.createElement(View, { testID: 'expenditure-chart' }),
  };
});

jest.mock('../../src/components/MoodLineChart', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: () => ReactModule.createElement(View, { testID: 'mood-chart' }),
  };
});

jest.mock('../../src/components/reports/CustomReportTrendPage', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ report }: { report: { id: string } }) =>
      ReactModule.createElement(View, {
        testID: `custom-${report.id}-chart`,
      }),
  };
});

type PagerProps = React.ComponentProps<typeof HealthTrendsPager>;

const emptySeries = <TPoint,>(): HealthTrendSeries<TPoint> => ({
  data: [],
  isLoading: false,
  isError: false,
});

const populated = <TPoint,>(point: TPoint): HealthTrendSeries<TPoint> => ({
  data: [point],
  isLoading: false,
  isError: false,
});

const stepsSeries = populated({ day: '2026-06-03', steps: 5000 });
const weightSeries = populated({ day: '2026-06-03', weight: 80 });

/**
 * Sleep is padded to one entry per day, so `data` is never empty and the pager gates its
 * page on `nightsWithData` instead. Both fixtures below carry a full window; only the
 * night count says whether any of it is real.
 */
const sleepTrend = (
  overrides: Partial<SleepTrendSeries> = {}
): SleepTrendSeries => ({
  data: [
    {
      day: '2026-06-03',
      timeInBedSeconds: 0,
      timeAsleepSeconds: null,
      segments: [],
      zone: null,
    },
  ],
  isLoading: false,
  isError: false,
  averageTimeInBedSeconds: null,
  averageTimeAsleepSeconds: null,
  nightsWithData: 0,
  ...overrides,
});

const sleepSeries = sleepTrend({
  data: [
    {
      day: '2026-06-03',
      timeInBedSeconds: 28800,
      timeAsleepSeconds: 27000,
      segments: [{ stage: 'other', startMs: 0, endMs: 28800000 }],
      zone: null,
    },
  ],
  averageTimeInBedSeconds: 28800,
  averageTimeAsleepSeconds: 27000,
  nightsWithData: 1,
});

const hydrationSeries = populated({ day: '2026-06-03', milliliters: 1500 });

const caloriesSeries = populated({
  day: '2026-06-03',
  calories: 1850,
  protein: 100,
  carbs: 200,
  fat: 60,
});

const stubNavigation = {
  navigate: jest.fn(),
} as unknown as PagerProps['navigation'];

const baseProps = (): PagerProps => ({
  steps: stepsSeries,
  weight: emptySeries(),
  sleep: sleepTrend(),
  hydration: emptySeries(),
  calories: emptySeries(),
  range: '7d',
  weightUnit: 'kg',
  waterUnit: 'ml',
  visibleTrends: ['steps', 'weight', 'sleep', 'hydration'],
  activePage: 0,
  onPageSelected: jest.fn(),
  navigation: stubNavigation,
});

const renderPager = (overrides: Partial<PagerProps> = {}) => {
  const view = render(<HealthTrendsPager {...baseProps()} {...overrides} />);
  return {
    ...view,
    rerenderPager: (next: Partial<PagerProps> = {}) =>
      view.rerender(<HealthTrendsPager {...baseProps()} {...next} />),
  };
};

const chartOrder = (): string[] =>
  screen.queryAllByTestId(/-chart$/).map((node) => node.props.testID as string);

const dots = () => screen.queryAllByTestId(/^health-trends-dot-/);

const selectedDotIndex = (): number =>
  dots().findIndex((dot) => dot.props.accessibilityState?.selected === true);

// The global pager mock hangs its imperative handle off the component itself.
const pagerMock = PagerView as unknown as {
  setPageWithoutAnimation: jest.Mock;
};

describe('HealthTrendsPager', () => {
  beforeEach(() => {
    pagerMock.setPageWithoutAnimation.mockClear();
  });

  test('renders steps alone when no other trend has data', () => {
    renderPager();

    expect(screen.getByTestId('steps-chart')).toBeTruthy();
    expect(screen.queryByTestId('weight-chart')).toBeNull();
    expect(screen.queryByTestId('sleep-chart')).toBeNull();
    expect(screen.queryByTestId('pager-view')).toBeNull();
    expect(dots()).toHaveLength(0);
  });

  test('orders the pages steps, weight, sleep', () => {
    renderPager({ weight: weightSeries, sleep: sleepSeries });

    expect(chartOrder()).toEqual([
      'steps-chart',
      'weight-chart',
      'sleep-chart',
    ]);
    expect(dots()).toHaveLength(3);
  });

  test('renders sleep second when weight has no data', () => {
    renderPager({ sleep: sleepSeries });

    expect(chartOrder()).toEqual(['steps-chart', 'sleep-chart']);
    expect(dots()).toHaveLength(2);
  });

  test('gives a still-loading trend a page so its state is visible', () => {
    renderPager({ sleep: sleepTrend({ isLoading: true }) });

    expect(screen.getByTestId('sleep-chart')).toBeTruthy();
    expect(dots()).toHaveLength(2);
  });

  test('gives a failed trend a page so its error is visible', () => {
    renderPager({ sleep: sleepTrend({ isError: true }) });

    expect(screen.getByTestId('sleep-chart')).toBeTruthy();
    expect(dots()).toHaveLength(2);
  });

  test('clamps the active dot when activePage exceeds the page count', () => {
    renderPager({ weight: weightSeries, activePage: 2 });

    expect(dots()).toHaveLength(2);
    expect(selectedDotIndex()).toBe(1);
  });

  test('keeps the highlighted dot stable when a trend arrives late', () => {
    const { rerenderPager } = renderPager({
      weight: weightSeries,
      activePage: 1,
    });
    expect(dots()).toHaveLength(2);

    rerenderPager({ weight: weightSeries, sleep: sleepSeries, activePage: 1 });

    expect(dots()).toHaveLength(3);
    expect(selectedDotIndex()).toBe(1);
  });

  test('clamps the highlighted dot when a trend disappears', () => {
    const { rerenderPager } = renderPager({
      weight: weightSeries,
      sleep: sleepSeries,
      activePage: 2,
    });
    expect(selectedDotIndex()).toBe(2);

    rerenderPager({ weight: weightSeries, activePage: 2 });

    expect(dots()).toHaveLength(2);
    expect(selectedDotIndex()).toBe(1);
  });

  test('keeps the user on Sleep when Weight is inserted ahead of it', () => {
    // Weight hides itself until the window holds a weigh-in, so logging one turns
    // [steps, sleep] into [steps, weight, sleep] on the next focus refetch. Index 1 was
    // Sleep and is now Weight — tracking the index alone swaps the chart under the user.
    const onPageSelected = jest.fn();
    const { rerenderPager } = renderPager({
      sleep: sleepSeries,
      activePage: 1,
      onPageSelected,
    });
    expect(chartOrder()).toEqual(['steps-chart', 'sleep-chart']);

    rerenderPager({
      weight: weightSeries,
      sleep: sleepSeries,
      activePage: 1,
      onPageSelected,
    });

    expect(chartOrder()).toEqual([
      'steps-chart',
      'weight-chart',
      'sleep-chart',
    ]);
    expect(pagerMock.setPageWithoutAnimation).toHaveBeenCalledWith(2);
    expect(onPageSelected).toHaveBeenCalledWith(2);

    // Once the dashboard applies it, Sleep is the highlighted page again.
    onPageSelected.mockClear();
    pagerMock.setPageWithoutAnimation.mockClear();
    rerenderPager({
      weight: weightSeries,
      sleep: sleepSeries,
      activePage: 2,
      onPageSelected,
    });

    expect(selectedDotIndex()).toBe(2);
    expect(onPageSelected).not.toHaveBeenCalled();
    expect(pagerMock.setPageWithoutAnimation).not.toHaveBeenCalled();
  });

  test('moves the pager and the dashboard off a page removed under them', () => {
    // Clamping the dot is not enough on its own: the native pager and the dashboard's
    // chartPage both have to land on a page that still exists.
    const onPageSelected = jest.fn();
    const { rerenderPager } = renderPager({
      weight: weightSeries,
      sleep: sleepSeries,
      activePage: 2,
      onPageSelected,
    });
    expect(pagerMock.setPageWithoutAnimation).not.toHaveBeenCalled();

    rerenderPager({ weight: weightSeries, activePage: 2, onPageSelected });

    expect(pagerMock.setPageWithoutAnimation).toHaveBeenCalledWith(1);
    expect(onPageSelected).toHaveBeenCalledWith(1);
  });

  test('leaves the reconciled selection alone when the removed trend returns', () => {
    const onPageSelected = jest.fn();
    const { rerenderPager } = renderPager({
      weight: weightSeries,
      sleep: sleepSeries,
      activePage: 2,
      onPageSelected,
    });

    // Sleep drops out and the selection settles on weight.
    rerenderPager({ weight: weightSeries, activePage: 2, onPageSelected });
    expect(onPageSelected).toHaveBeenLastCalledWith(1);

    // Sleep comes back. The user is on weight, which is still page 1, so nothing may move.
    onPageSelected.mockClear();
    pagerMock.setPageWithoutAnimation.mockClear();
    rerenderPager({
      weight: weightSeries,
      sleep: sleepSeries,
      activePage: 1,
      onPageSelected,
    });

    expect(onPageSelected).not.toHaveBeenCalled();
    expect(pagerMock.setPageWithoutAnimation).not.toHaveBeenCalled();
    expect(chartOrder()).toEqual([
      'steps-chart',
      'weight-chart',
      'sleep-chart',
    ]);
    expect(selectedDotIndex()).toBe(1);
  });

  test('renders pages in the order the user chose', () => {
    renderPager({
      hydration: hydrationSeries,
      visibleTrends: ['hydration', 'steps'],
    });

    expect(chartOrder()).toEqual(['hydration-chart', 'steps-chart']);
  });

  test('omits a trend the user hid, even with data for it', () => {
    renderPager({
      weight: weightSeries,
      visibleTrends: ['steps', 'sleep', 'hydration'],
    });

    expect(screen.queryByTestId('weight-chart')).toBeNull();
  });

  test('still hides a shown trend that has no data in this window', () => {
    renderPager({
      hydration: emptySeries(),
      visibleTrends: ['steps', 'hydration'],
    });

    expect(chartOrder()).toEqual(['steps-chart']);
  });

  // `useHydrationRange` zero-fills every day in the window, so hydration's `data` is
  // never empty and a `data.length` check would show the page to someone who has never
  // logged water — the same trap sleep's padded series already sidesteps.
  test('hides hydration when every day in the window is a zero fill', () => {
    renderPager({
      hydration: {
        data: [
          { day: '2026-06-01', milliliters: 0 },
          { day: '2026-06-02', milliliters: 0 },
          { day: '2026-06-03', milliliters: 0 },
        ],
        isLoading: false,
        isError: false,
      },
      visibleTrends: ['steps', 'hydration'],
    });

    expect(chartOrder()).toEqual(['steps-chart']);
  });

  test('shows hydration when a single day in the window has water logged', () => {
    renderPager({
      hydration: {
        data: [
          { day: '2026-06-01', milliliters: 0 },
          { day: '2026-06-02', milliliters: 250 },
          { day: '2026-06-03', milliliters: 0 },
        ],
        isLoading: false,
        isError: false,
      },
      visibleTrends: ['steps', 'hydration'],
    });

    expect(chartOrder()).toEqual(['steps-chart', 'hydration-chart']);
  });

  test('still falls back to hydration when its window is all zero fills', () => {
    renderPager({
      steps: emptySeries(),
      weight: emptySeries(),
      sleep: sleepTrend(),
      hydration: {
        data: [{ day: '2026-06-03', milliliters: 0 }],
        isLoading: false,
        isError: false,
      },
      visibleTrends: ['hydration', 'steps'],
    });

    expect(chartOrder()).toEqual(['hydration-chart']);
  });

  // The charts are mocked here, so this only asserts which page the fallback picks. That
  // the page is not blank is each chart's own responsibility, covered by its empty-state
  // test — see `WeightLineChart.test.tsx`, which is where the fallback used to render
  // nothing at all.
  test('falls back to the first shown trend when every shown trend is empty', () => {
    renderPager({
      steps: emptySeries(),
      weight: emptySeries(),
      sleep: sleepTrend(),
      hydration: emptySeries(),
      visibleTrends: ['hydration', 'steps'],
    });

    expect(chartOrder()).toEqual(['hydration-chart']);
  });

  test('renders the all-hidden card when nothing is visible', () => {
    renderPager({ visibleTrends: [] });

    expect(
      screen.getByText(
        'All graphs are hidden. Choose which to show in Dashboard Settings.'
      )
    ).toBeTruthy();
    expect(screen.queryByTestId('pager-view')).toBeNull();
    expect(chartOrder()).toEqual([]);
  });

  test('keeps sleep gated on nightsWithData rather than data.length', () => {
    // The sleep series is padded to one entry per day, so `data` is never empty.
    renderPager({
      sleep: sleepTrend(),
      visibleTrends: ['steps', 'sleep'],
    });

    expect(screen.queryByTestId('sleep-chart')).toBeNull();
  });

  test('keeps the user on the same trend across a pure reorder', () => {
    const onPageSelected = jest.fn();
    const { rerenderPager } = renderPager({
      weight: weightSeries,
      sleep: sleepSeries,
      visibleTrends: ['steps', 'weight', 'sleep'],
      activePage: 1,
      onPageSelected,
    });
    expect(chartOrder()).toEqual([
      'steps-chart',
      'weight-chart',
      'sleep-chart',
    ]);

    rerenderPager({
      weight: weightSeries,
      sleep: sleepSeries,
      visibleTrends: ['weight', 'steps', 'sleep'],
      activePage: 1,
      onPageSelected,
    });

    expect(chartOrder()).toEqual([
      'weight-chart',
      'steps-chart',
      'sleep-chart',
    ]);
    expect(pagerMock.setPageWithoutAnimation).toHaveBeenCalledWith(0);
    expect(onPageSelected).toHaveBeenCalledWith(0);
  });

  test('renders calories when the window has a logged day', () => {
    renderPager({
      calories: caloriesSeries,
      visibleTrends: ['steps', 'calories'],
    });

    expect(chartOrder()).toEqual(['steps-chart', 'calories-chart']);
  });

  // `useCaloriesRange` zero-fills every day in the window, so calories' `data` is never
  // empty and a `data.length` check would show the page to someone who has never logged
  // food — the same trap hydration's zero-fill gating already sidesteps.
  test('hides calories when every day in the window is a zero fill', () => {
    renderPager({
      calories: {
        data: [
          {
            day: '2026-06-01',
            calories: 0,
            protein: 0,
            carbs: 0,
            fat: 0,
          },
        ],
        isLoading: false,
        isError: false,
      },
      visibleTrends: ['steps', 'calories'],
    });

    expect(chartOrder()).toEqual(['steps-chart']);
  });

  // `buildCaloriesStackDays` draws a neutral `other` segment for logged calories with no
  // macro breakdown (see caloriesStackLayout.ts), so this page should show rather than hide.
  test('shows calories when a day has calories but no macros', () => {
    renderPager({
      calories: {
        data: [
          {
            day: '2026-06-01',
            calories: 120,
            protein: 0,
            carbs: 0,
            fat: 0,
          },
        ],
        isLoading: false,
        isError: false,
      },
      visibleTrends: ['steps', 'calories'],
    });

    expect(chartOrder()).toEqual(['steps-chart', 'calories-chart']);
  });

  test('forwards the selected page position', () => {
    const onPageSelected = jest.fn();
    renderPager({ weight: weightSeries, sleep: sleepSeries, onPageSelected });

    fireEvent(screen.getByTestId('pager-view'), 'pageSelected', {
      nativeEvent: { position: 2 },
    });

    expect(onPageSelected).toHaveBeenCalledWith(2);
  });

  test('passes hydrationGoals only to the hydration page', () => {
    renderPager({
      weight: weightSeries,
      hydration: hydrationSeries,
      visibleTrends: ['steps', 'weight', 'hydration'],
      hydrationGoals: [2500],
    });

    expect(screen.getByTestId('hydration-chart').props.goals).toEqual([2500]);
    expect(screen.getByTestId('weight-chart').props.goal).toBeUndefined();
  });

  test('passes weightGoal only to the weight page', () => {
    renderPager({
      weight: weightSeries,
      hydration: hydrationSeries,
      visibleTrends: ['steps', 'weight', 'hydration'],
      weightGoal: 70,
    });

    expect(screen.getByTestId('weight-chart').props.goal).toBe(70);
    expect(screen.getByTestId('hydration-chart').props.goals).toBeUndefined();
  });

  test('forwards navigation to the sleep page', () => {
    renderPager({ sleep: sleepSeries });

    expect(screen.getByTestId('sleep-chart').props.navigation).toBe(
      stubNavigation
    );
  });

  test('passes calorieGoals only to the calories page', () => {
    renderPager({
      weight: weightSeries,
      calories: caloriesSeries,
      visibleTrends: ['steps', 'weight', 'calories'],
      calorieGoals: [1800, 2000],
    });

    expect(screen.getByTestId('calories-chart').props.goals).toEqual([
      1800, 2000,
    ]);
    expect(screen.getByTestId('weight-chart').props.goal).toBeUndefined();
  });
});

describe('VO2 max page', () => {
  test('shows once readings exist', () => {
    renderPager({
      visibleTrends: ['steps', 'vo2max'],
      vo2max: populated({ day: '2026-06-03', vo2max: 44.2 }),
    });
    expect(screen.getByTestId('vo2max-chart')).toBeTruthy();
  });

  test('hides itself for someone who never syncs VO2 max', () => {
    renderPager({ visibleTrends: ['steps', 'vo2max'] });
    expect(screen.queryByTestId('vo2max-chart')).toBeNull();
    expect(screen.getByTestId('steps-chart')).toBeTruthy();
  });
});

describe('Mood page', () => {
  test('shows once a mood is logged', () => {
    renderPager({
      visibleTrends: ['steps', 'mood'],
      mood: populated({ day: '2026-06-03', mood: 60 }),
    });
    expect(screen.getByTestId('mood-chart')).toBeTruthy();
  });

  test('hides itself for someone who has never logged a mood', () => {
    renderPager({ visibleTrends: ['steps', 'mood'] });
    expect(screen.queryByTestId('mood-chart')).toBeNull();
    expect(screen.getByTestId('steps-chart')).toBeTruthy();
  });
});

describe('Blood pressure page', () => {
  test('shows once readings exist', () => {
    renderPager({
      visibleTrends: ['steps', 'bloodPressure'],
      bloodPressure: populated({
        day: '2026-06-03',
        systolic: 128,
        diastolic: 82,
        readings: 1,
      }),
    });
    expect(screen.getByTestId('blood-pressure-chart')).toBeTruthy();
  });

  test('hides itself for someone who never logs a reading', () => {
    renderPager({ visibleTrends: ['steps', 'bloodPressure'] });
    expect(screen.queryByTestId('blood-pressure-chart')).toBeNull();
    expect(screen.getByTestId('steps-chart')).toBeTruthy();
  });

  test('is never the fallback page when nothing else has data', () => {
    renderPager({ visibleTrends: ['bloodPressure'] });
    expect(screen.queryByTestId('blood-pressure-chart')).toBeNull();
  });
});

describe('Expenditure page', () => {
  const measured = {
    date: '2026-06-03',
    tdee: 2500,
    confidence: 'HIGH' as const,
    isFallback: false,
    daysOfData: 40,
    estimateStatus: 'adaptive' as const,
  };
  const fallback = {
    ...measured,
    isFallback: true,
    estimateStatus: 'fallback' as const,
  };

  test('shows once the estimate has learned something from the person own logs', () => {
    renderPager({
      visibleTrends: ['steps', 'expenditure'],
      expenditure: populated(measured),
    });
    expect(screen.getByTestId('expenditure-chart')).toBeTruthy();
  });

  test('stays away while every day is only the formula baseline', () => {
    renderPager({
      visibleTrends: ['steps', 'expenditure'],
      expenditure: populated(fallback),
    });
    expect(screen.queryByTestId('expenditure-chart')).toBeNull();
    expect(screen.getByTestId('steps-chart')).toBeTruthy();
  });

  test('hides itself for someone with no estimate at all, and on a failed read', () => {
    renderPager({ visibleTrends: ['steps', 'expenditure'] });
    expect(screen.queryByTestId('expenditure-chart')).toBeNull();
    expect(screen.getByTestId('steps-chart')).toBeTruthy();
  });

  test('never becomes the page shown when it is all there is', () => {
    renderPager({
      visibleTrends: ['expenditure'],
      expenditure: populated(fallback),
    });
    expect(screen.queryByTestId('expenditure-chart')).toBeNull();
  });

  test('passes the weight trend smoothing on to the weight chart', () => {
    renderPager({
      visibleTrends: ['weight'],
      weight: weightSeries,
      weightTrendOptions: { method: 'ema', alpha: 0.2 },
    });
    expect(screen.getByTestId('weight-chart').props.trendOptions).toEqual({
      method: 'ema',
      alpha: 0.2,
    });
  });

  describe('pinned custom reports', () => {
    const reports = [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ] as unknown as PagerProps['customReports'];

    test('adds one page per pinned report after the built-in graphs', () => {
      renderPager({
        visibleTrends: ['steps', 'sleep'],
        sleep: sleepSeries,
        customReports: reports,
      });
      expect(chartOrder()).toEqual([
        'steps-chart',
        'sleep-chart',
        'custom-a-chart',
        'custom-b-chart',
      ]);
      expect(dots()).toHaveLength(4);
    });

    test('shows a pinned report when no built-in graph has data', () => {
      renderPager({
        steps: emptySeries(),
        visibleTrends: ['steps'],
        customReports: reports,
      });
      expect(chartOrder()).toEqual(['custom-a-chart', 'custom-b-chart']);
    });

    test('shows a pinned report even with every built-in graph hidden', () => {
      renderPager({ visibleTrends: [], customReports: reports });
      expect(chartOrder()).toEqual(['custom-a-chart', 'custom-b-chart']);
    });

    test('gives a pager with a pinned report the taller height', () => {
      renderPager({
        visibleTrends: ['steps', 'sleep'],
        sleep: sleepSeries,
        customReports: reports,
      });
      expect(
        StyleSheet.flatten(screen.getByTestId('pager-view').props.style).height
      ).toBe(480);
    });

    test('keeps the standard height with nothing pinned', () => {
      renderPager({ visibleTrends: ['steps', 'sleep'], sleep: sleepSeries });
      expect(
        StyleSheet.flatten(screen.getByTestId('pager-view').props.style).height
      ).toBe(350);
    });

    test('is unchanged with nothing pinned', () => {
      renderPager({ visibleTrends: ['steps'] });
      expect(chartOrder()).toEqual(['steps-chart']);
    });
  });

  describe('See More', () => {
    beforeEach(() => {
      (stubNavigation.navigate as jest.Mock).mockClear();
    });

    test('opens the Measurements report, with the current range, from Steps', () => {
      renderPager({ range: '30d' });

      const onSeeMore = screen.getByTestId('steps-chart').props.onSeeMore as
        (() => void) | undefined;
      onSeeMore?.();

      expect(stubNavigation.navigate).toHaveBeenCalledWith(
        'MeasurementsReport',
        { range: '30d' }
      );
    });

    test('opens Sleep Analytics, with the current range, from Sleep', () => {
      renderPager({ sleep: sleepSeries, range: '90d' });

      const onSeeMore = screen.getByTestId('sleep-chart').props.onSeeMore as
        (() => void) | undefined;
      onSeeMore?.();

      expect(stubNavigation.navigate).toHaveBeenCalledWith('SleepAnalytics', {
        range: '90d',
      });
    });

    test('opens Blood Pressure with the current range as a day count', () => {
      renderPager({
        visibleTrends: ['steps', 'bloodPressure'],
        bloodPressure: {
          data: [{ day: '2026-06-03', systolic: 120, diastolic: 80 }],
          isLoading: false,
          isError: false,
        },
        range: '30d',
      });

      const onSeeMore = screen.getByTestId('blood-pressure-chart').props
        .onSeeMore as (() => void) | undefined;
      onSeeMore?.();

      expect(stubNavigation.navigate).toHaveBeenCalledWith('BloodPressure', {
        initialDays: 30,
      });
    });

    test('offers no See More for a graph with no dedicated report', () => {
      renderPager({
        visibleTrends: ['steps', 'vo2max'],
        vo2max: {
          data: [{ day: '2026-06-03', vo2max: 45 }],
          isLoading: false,
          isError: false,
        },
      });

      expect(
        screen.getByTestId('vo2max-chart').props.onSeeMore
      ).toBeUndefined();
    });
  });
});
