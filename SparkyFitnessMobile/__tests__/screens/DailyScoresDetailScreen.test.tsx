import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { DailyScoresResponse } from '@workspace/shared';
import DailyScoresDetailScreen from '../../src/screens/DailyScoresDetailScreen';
import { useDailyScores } from '../../src/hooks/useDailyScores';
import { useDailyScoresRange } from '../../src/hooks/useDailyScoresRange';
import { useMorningRecovery } from '../../src/hooks/useMorningRecovery';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/components/ProgressRing', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="progress-ring" /> };
});

jest.mock('../../src/hooks/useDailyScores', () => ({
  useDailyScores: jest.fn(),
}));

jest.mock('../../src/hooks/useDailyScoresRange', () => ({
  useDailyScoresRange: jest.fn(),
}));

jest.mock('../../src/hooks/useMorningRecovery', () => ({
  useMorningRecovery: jest.fn(),
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { time_format: 'HH:mm' } }),
}));

jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));

const sampleScores = (): DailyScoresResponse => ({
  date: '2026-11-02',
  recovery: {
    score: 97,
    status: 'ok',
    readiness: {
      score: 97,
      level: 'high',
      factors: { hrv: 100, restingHeartRate: 100, sleep: 89 },
      weakest: null,
    },
  },
  strain: {
    score: 40,
    status: 'ok',
    level: 'moderate',
    raw: 140,
    anchor: 495,
    components: { cardio: 40, muscular: 80, allDay: 20 },
    effortAssumed: true,
  },
  sleep: {
    score: 81,
    status: 'ok',
    parts: [
      { key: 'duration', weight: 45, score: 100, points: 45 },
      { key: 'regularity', weight: 25, score: null, points: 0 },
    ],
    needHours: 7,
    scoreSource: 'device',
    sparkyScore: 99,
    deviceScore: 81,
    source: 'garmin',
  },
});

const props = {
  navigation: {} as never,
  route: { key: 'DailyScoresDetail', name: 'DailyScoresDetail' } as never,
};

beforeAll(async () => {
  await initializeI18n('en');
});

describe('DailyScoresDetailScreen', () => {
  beforeEach(() => {
    jest.mocked(useMorningRecovery).mockReturnValue({
      rows: undefined,
      isLoading: false,
      isError: false,
      isFuture: false,
      isUnsupported: true,
    });
    jest.mocked(useDailyScores).mockReturnValue({
      scores: sampleScores(),
      isLoading: false,
      isError: false,
    });
    jest.mocked(useDailyScoresRange).mockReturnValue({
      days: [
        {
          date: '2026-11-01',
          recovery: { score: 80, status: 'ok' },
          strain: { score: null, status: 'noData' },
          sleep: { score: 70, scoreSource: 'sparky' },
        },
        {
          date: '2026-11-02',
          recovery: { score: 97, status: 'ok' },
          strain: { score: 40, status: 'ok' },
          sleep: { score: 81, scoreSource: 'device' },
        },
      ],
      isLoading: false,
      isError: false,
    });
  });

  it('shows the Recovery tab by default with contributor weights', () => {
    render(<DailyScoresDetailScreen {...props} />);
    expect(screen.getByTestId('daily-scores-tab-recovery')).toBeTruthy();
    expect(screen.getByText('97')).toBeTruthy();
    expect(screen.getByText('Heart rate variability')).toBeTruthy();
    expect(screen.getByText('45% weight')).toBeTruthy();
    expect(screen.getByText(/does not rule out illness/)).toBeTruthy();
  });

  it.each([
    { reason: 'the morning request fails', isError: true },
    { reason: 'the historical date has no recorded night', isError: false },
  ])('opens the seven-night calculation when $reason', ({ isError }) => {
    jest.mocked(useMorningRecovery).mockReturnValue({
      rows: isError
        ? undefined
        : [
            {
              date: '2026-11-02',
              score: null,
              status: 'noData',
              source: null,
              missing: ['sleep', 'hrv', 'rhr'],
              morning: { state: 'historical', score: null, fixedAt: null },
            },
          ],
      isLoading: false,
      isError,
      isFuture: false,
      isUnsupported: false,
    });

    render(
      <DailyScoresDetailScreen
        {...props}
        route={{ ...props.route, params: { date: '2026-11-02' } }}
      />
    );

    expect(screen.getByRole('tab', { name: '7-night recovery' })).toBeTruthy();
    expect(screen.getByText('97')).toBeTruthy();
    expect(screen.getByText('High 7-night score')).toBeTruthy();
    expect(screen.queryByText('Morning recovery unavailable')).toBeNull();
    expect(
      screen.queryByText('Morning recovery needs HRV and resting heart rate.')
    ).toBeNull();
    expect(useDailyScoresRange).toHaveBeenLastCalledWith('2026-11-02', 7, true);
  });

  it('shows morning recovery and keeps the seven-night calculation collapsed', () => {
    jest.mocked(useMorningRecovery).mockReturnValue({
      isLoading: false,
      isError: false,
      isFuture: false,
      isUnsupported: false,
      rows: [
        {
          date: '2026-11-01',
          score: 74,
          morning: { state: 'historical', score: null, fixedAt: null },
        },
        {
          date: '2026-11-02',
          score: 81,
          morning: { state: 'provisional', score: 81, fixedAt: null },
        },
      ],
    });
    render(
      <DailyScoresDetailScreen
        {...props}
        route={{
          key: 'DailyScoresDetail',
          name: 'DailyScoresDetail',
          params: { date: '2026-11-02' },
        }}
      />
    );
    expect(screen.getByRole('tab', { name: 'Recovery' })).toBeTruthy();
    expect(screen.getByText('81')).toBeTruthy();
    expect(screen.getByText('Ready to go')).toBeTruthy();
    expect(screen.getByText(/Around 50 is normal for you/)).toBeTruthy();
    expect(
      screen.getByText('This value may change while sleep data syncs.')
    ).toBeTruthy();
    expect(screen.getByText(/Days without a saved value/)).toBeTruthy();
    expect(screen.queryByText('97')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: '7-night recovery' }));
    expect(screen.getByText('97')).toBeTruthy();
  });

  it('shows the saved Recovery ranges and distinguishes the later score', () => {
    const inputs = {
      wakeAt: '2026-11-02T06:00:00Z',
      hrv: 55,
      rhr: 60,
      wrist: 34.2,
      resp: 14.8,
      spo2: 0.96,
      sleepMinutes: 459,
      sleepGoalMinutes: 450,
      ranges: { hrv: { low: 48, high: 63 }, spo2: { low: 94, high: 99 } },
      dailyFallback: { spo2: { date: '2026-11-01' } },
    };
    const recent: ReturnType<typeof useMorningRecovery> = {
      isLoading: false,
      isError: false,
      isFuture: false,
      isUnsupported: false,
      rows: [
        {
          date: '2026-11-02',
          source: 'healthkit',
          score: 73,
          nightInputs: { ...inputs, hrv: 88, sleepGoalMinutes: 480 },
          morning: {
            state: 'fixed',
            score: 45,
            fixedAt: '2026-11-02T08:30:00Z',
            point: { source: 'healthkit', nightInputs: inputs },
          },
        },
      ],
    };
    jest.mocked(useMorningRecovery).mockImplementation((_day, days) =>
      days === 7
        ? recent
        : {
            isLoading: false,
            isError: true,
            isFuture: false,
            isUnsupported: false,
            rows: undefined,
          }
    );
    render(
      <DailyScoresDetailScreen
        {...props}
        route={{
          key: 'DailyScoresDetail',
          name: 'DailyScoresDetail',
          params: { date: '2026-11-02' },
        }}
      />
    );
    expect(screen.getByText('45')).toBeTruthy();
    expect(screen.getByText('55 ms')).toBeTruthy();
    expect(screen.getByText('Sleep goal reached')).toBeTruthy();
    expect(screen.getByText('48 ms – 63 ms')).toBeTruthy();
    expect(screen.getByText('96%')).toBeTruthy();
    expect(screen.getByText(/94% – 99% · Day average/)).toBeTruthy();
    expect(
      screen.getByText('Latest recalculation · 73 out of 100')
    ).toBeTruthy();
    expect(screen.queryByText('88 ms')).toBeNull();
    fireEvent.press(screen.getByRole('tab', { name: '30d' }));
    expect(screen.getByText('45')).toBeTruthy();
    expect(screen.getByText('55 ms')).toBeTruthy();
  });

  it('switches to Strain and Sleep tabs', () => {
    render(<DailyScoresDetailScreen {...props} />);

    fireEvent.press(screen.getByRole('tab', { name: 'Strain' }));
    expect(screen.getByTestId('daily-scores-tab-strain')).toBeTruthy();
    expect(screen.getByText('Cardio workouts')).toBeTruthy();
    expect(screen.getByText('40 load points')).toBeTruthy();
    expect(screen.getByText('Lifting')).toBeTruthy();
    expect(screen.getByText(/about 495 load points/)).toBeTruthy();
    expect(screen.getByText(/counted as hard \(RPE 8\)/)).toBeTruthy();

    fireEvent.press(screen.getByRole('tab', { name: 'Sleep' }));
    expect(screen.getByTestId('daily-scores-tab-sleep')).toBeTruthy();
    expect(screen.getByText('Restorative')).toBeTruthy();
    expect(screen.getByText('Daily score reported by Garmin')).toBeTruthy();
    expect(screen.getByText('How Sparky scored the night: 99')).toBeTruthy();
    expect(screen.getByText('not recorded')).toBeTruthy();
    expect(screen.getByText('Scored against a need of 7 h.')).toBeTruthy();
  });

  it('loads the day it was opened on', () => {
    render(
      <DailyScoresDetailScreen
        navigation={{} as never}
        route={
          {
            key: 'DailyScoresDetail',
            name: 'DailyScoresDetail',
            params: { date: '2026-11-02' },
          } as never
        }
      />
    );
    expect(jest.mocked(useDailyScores)).toHaveBeenCalledWith('2026-11-02');
  });

  it('shows a 7-day history ending on the day, and 30 days on request', () => {
    render(
      <DailyScoresDetailScreen
        navigation={{} as never}
        route={
          {
            key: 'DailyScoresDetail',
            name: 'DailyScoresDetail',
            params: { date: '2026-11-02' },
          } as never
        }
      />
    );
    expect(screen.getByTestId('daily-scores-trend')).toBeTruthy();
    expect(screen.getByTestId('daily-score-trend-chart')).toBeTruthy();
    expect(jest.mocked(useDailyScoresRange)).toHaveBeenLastCalledWith(
      '2026-11-02',
      7,
      true
    );

    fireEvent.press(screen.getByRole('tab', { name: '30d' }));
    expect(jest.mocked(useDailyScoresRange)).toHaveBeenLastCalledWith(
      '2026-11-02',
      30,
      true
    );
  });

  it('says so when the period has no scores', () => {
    jest.mocked(useDailyScoresRange).mockReturnValue({
      days: [
        {
          date: '2026-11-02',
          recovery: { score: null, status: 'learning' },
          strain: { score: null, status: 'noData' },
          sleep: { score: null, scoreSource: null },
        },
      ],
      isLoading: false,
      isError: false,
    });
    render(<DailyScoresDetailScreen {...props} />);
    expect(screen.getByText('No scores for this period yet.')).toBeTruthy();
  });

  it('keeps seven-night history available when the selected day is in the future', () => {
    jest.mocked(useMorningRecovery).mockReturnValue({
      rows: undefined,
      isLoading: false,
      isError: false,
      isFuture: true,
      isUnsupported: false,
    });

    render(
      <DailyScoresDetailScreen
        {...props}
        route={{ ...props.route, params: { date: '2026-11-03' } }}
      />
    );

    expect(useDailyScoresRange).toHaveBeenLastCalledWith('2026-11-03', 7, true);
    expect(screen.getByRole('tab', { name: '7-night recovery' })).toBeTruthy();
    fireEvent.press(
      screen.getByRole('button', { name: 'Show daily values', expanded: false })
    );
    expect(screen.getByText(/· 80$/)).toBeTruthy();
    expect(screen.queryByText('No scores for this period yet.')).toBeNull();

    fireEvent.press(screen.getByRole('tab', { name: '30d' }));
    expect(useDailyScoresRange).toHaveBeenLastCalledWith(
      '2026-11-03',
      30,
      true
    );
    expect(useMorningRecovery).toHaveBeenLastCalledWith(
      '2026-11-03',
      30,
      false
    );
  });

  it('labels a selected historical result as recalculated', () => {
    jest.mocked(useMorningRecovery).mockReturnValue({
      rows: [
        {
          date: '2026-11-02',
          score: 61,
          morning: { state: 'historical', score: null, fixedAt: null },
        },
      ],
      isUnsupported: false,
      isFuture: false,
      isLoading: false,
      isError: false,
    });
    render(
      <DailyScoresDetailScreen
        {...props}
        route={{ ...props.route, params: { date: '2026-11-02' } }}
      />
    );
    expect(screen.getByText('Recalculated')).toBeTruthy();
  });

  it('keeps the existing 7-night score when 28 nights are insufficient for morning recovery', () => {
    jest.mocked(useMorningRecovery).mockReturnValue({
      rows: [
        {
          date: '2026-11-02',
          score: null,
          status: 'learning',
          source: 'healthkit',
          referenceNights: 20,
          missing: ['reference'],
          nightInputs: {
            wakeAt: '2026-11-02T06:00:00Z',
            sleepMinutes: 459,
            sleepGoalMinutes: 480,
            hrv: 55,
            rhr: 60,
            resp: null,
            spo2: null,
            wrist: null,
          },
          morning: { state: 'historical', score: null, fixedAt: null },
        },
      ],
      isUnsupported: false,
      isFuture: false,
      isLoading: false,
      isError: false,
    });
    render(
      <DailyScoresDetailScreen
        {...props}
        route={{ ...props.route, params: { date: '2026-11-02' } }}
      />
    );
    expect(screen.getByRole('tab', { name: '7-night recovery' })).toBeTruthy();
    expect(screen.getByText('97')).toBeTruthy();
    expect(
      screen.getByText('Morning recovery is still building your baseline.')
    ).toBeTruthy();
    expect(screen.getByText('Morning measurements')).toBeTruthy();
    expect(screen.queryByText(/Around 50 is normal for you/)).toBeNull();
    expect(screen.getByText('55 ms')).toBeTruthy();
    expect(useDailyScoresRange).toHaveBeenLastCalledWith('2026-11-02', 7, true);
  });

  it('keeps weekly breathing and temperature warnings descriptive', () => {
    const scores = sampleScores();
    jest.mocked(useDailyScores).mockReturnValue({
      scores: {
        ...scores,
        recovery: {
          ...scores.recovery,
          readiness: {
            ...scores.recovery.readiness,
            warnings: ['respiration', 'skinTemperature'],
          },
        },
      },
      isLoading: false,
      isError: false,
    });
    render(<DailyScoresDetailScreen {...props} />);
    expect(
      screen.getByText(/Your breathing rate .* it is not a diagnosis/)
    ).toBeTruthy();
    expect(
      screen.getByText(/Your skin temperature .* it is not a diagnosis/)
    ).toBeTruthy();
  });

  it('reveals fixed and recalculated daily values without requiring a chart gesture', () => {
    jest.mocked(useMorningRecovery).mockReturnValue({
      rows: [
        {
          date: '2026-11-01',
          score: 61,
          morning: { state: 'historical', score: null, fixedAt: null },
        },
        {
          date: '2026-11-02',
          score: 70,
          morning: {
            state: 'fixed',
            score: 58,
            fixedAt: new Date(2026, 10, 2, 15, 15).toISOString(),
          },
        },
      ],
      isUnsupported: false,
      isFuture: false,
      isLoading: false,
      isError: false,
    });
    render(
      <DailyScoresDetailScreen
        {...props}
        route={{ ...props.route, params: { date: '2026-11-02' } }}
      />
    );
    expect(screen.getByText('Fixed at 15:15')).toBeTruthy();
    fireEvent.press(
      screen.getByRole('button', { name: 'Show daily values', expanded: false })
    );
    expect(screen.getByText(/58 · Fixed/)).toBeTruthy();
    expect(screen.getByText(/61 · Recalculated/)).toBeTruthy();
    fireEvent.press(
      screen.getByRole('button', { name: 'Hide daily values', expanded: true })
    );
    expect(screen.queryByText(/58 · Fixed/)).toBeNull();
  });
});
