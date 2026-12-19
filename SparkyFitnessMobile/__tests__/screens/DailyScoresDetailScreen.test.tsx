import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { DailyScoresResponse } from '@workspace/shared';
import DailyScoresDetailScreen from '../../src/screens/DailyScoresDetailScreen';
import { useDailyScores } from '../../src/hooks/useDailyScores';
import { useDailyScoresRange } from '../../src/hooks/useDailyScoresRange';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/hooks/useDailyScores', () => ({
  useDailyScores: jest.fn(),
}));

jest.mock('../../src/hooks/useDailyScoresRange', () => ({
  useDailyScoresRange: jest.fn(),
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

  it('switches to Strain and Sleep tabs', () => {
    render(<DailyScoresDetailScreen {...props} />);

    fireEvent.press(screen.getByRole('tab', { name: 'Strain' }));
    expect(screen.getByTestId('daily-scores-tab-strain')).toBeTruthy();
    expect(screen.getByText('Cardio workouts')).toBeTruthy();
    expect(screen.getByText('Lifting')).toBeTruthy();
    expect(screen.getByText(/about 495 load points/)).toBeTruthy();
    expect(screen.getByText(/counted as hard \(RPE 8\)/)).toBeTruthy();

    fireEvent.press(screen.getByRole('tab', { name: 'Sleep' }));
    expect(screen.getByTestId('daily-scores-tab-sleep')).toBeTruthy();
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
      7
    );

    fireEvent.press(screen.getByRole('tab', { name: '30d' }));
    expect(jest.mocked(useDailyScoresRange)).toHaveBeenLastCalledWith(
      '2026-11-02',
      30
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
});
