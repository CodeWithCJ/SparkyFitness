import React from 'react';
import {
  fireEvent,
  render,
  renderAsync,
  screen,
} from '@testing-library/react-native';
import type { DailyScoresResponse } from '@workspace/shared';
import DailyScoresDashboardCard, {
  DailyScoresView,
} from '../../src/components/dashboard/cards/dailyScores/DailyScoresDashboardCard';
import { View } from 'react-native';
import { useDailyScoresRange } from '../../src/hooks/useDailyScoresRange';
import { useDailyScores } from '../../src/hooks/useDailyScores';
import { initializeI18n } from '../../src/localization/i18n';
import DashboardCardHost from '../../src/components/dashboard/DashboardCardHost';
import { newDashboardCard } from '../../src/utils/dashboardLayout';
import { refreshDashboardCards } from '../../src/utils/refreshDashboardCards';
import { QueryClient } from '@tanstack/react-query';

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

const scores = (
  overrides: Partial<DailyScoresResponse> = {}
): DailyScoresResponse => ({
  date: '2026-11-02',
  recovery: {
    score: 72,
    status: 'ok',
    readiness: {
      score: 72,
      level: 'high',
      factors: { hrv: 90, restingHeartRate: 80, sleep: 75 },
      weakest: null,
    },
  },
  strain: {
    score: 55,
    status: 'ok',
    level: 'moderate',
    raw: 140,
    anchor: 250,
    components: { cardio: 40, muscular: 80, allDay: 20 },
    effortAssumed: true,
  },
  sleep: {
    score: 84,
    status: 'ok',
    parts: [
      { key: 'duration', weight: 45, score: 90, points: 40.5 },
      { key: 'regularity', weight: 25, score: null, points: 0 },
    ],
    needHours: 8,
    scoreSource: 'device',
    sparkyScore: 79,
    deviceScore: 84,
    source: 'Oura',
  },
  ...overrides,
});

beforeAll(async () => {
  await initializeI18n('en');
});

describe('DailyScoresView', () => {
  it('shows the three scores with their words, Details link and the caveat', () => {
    render(<DailyScoresView scores={scores()} />);
    expect(screen.getByText('72')).toBeTruthy();
    expect(screen.getByText('55')).toBeTruthy();
    expect(screen.getByText('84')).toBeTruthy();
    expect(screen.getByText('Recovery')).toBeTruthy();
    expect(screen.getByText('Strain')).toBeTruthy();
    expect(screen.getByText('Sleep')).toBeTruthy();
    expect(screen.getByText('Oura')).toBeTruthy();
    expect(screen.getByText('Details')).toBeTruthy();
    expect(screen.getByText(/not a medical measurement/)).toBeTruthy();
  });

  it('opens the detail screen when tapped', () => {
    const onPressDetails = jest.fn();
    render(
      <DailyScoresView scores={scores()} onPressDetails={onPressDetails} />
    );
    fireEvent.press(screen.getByTestId('daily-scores-dashboard-card'));
    expect(onPressDetails).toHaveBeenCalledTimes(1);
  });

  it('says what is missing instead of drawing zeros', () => {
    render(
      <DailyScoresView
        scores={scores({
          recovery: {
            score: null,
            status: 'noData',
            readiness: {
              score: null,
              level: 'noData',
              factors: {},
              weakest: null,
            },
          },
          strain: {
            score: null,
            status: 'noData',
            level: 'noData',
            raw: 0,
            anchor: 0,
            components: { cardio: 0, muscular: 0, allDay: 0 },
            effortAssumed: false,
          },
          sleep: {
            score: null,
            status: 'noData',
            parts: [],
            needHours: null,
            deviceScore: null,
            source: null,
          },
        })}
      />
    );
    expect(screen.getByText('Needs a watch or ring')).toBeTruthy();
    expect(screen.getAllByText('No data')).toHaveLength(2);
    expect(screen.getAllByText('–')).toHaveLength(3);
  });

  it("labels Sparky's own score when the source gave none", () => {
    render(
      <DailyScoresView
        scores={scores({
          sleep: {
            score: 78,
            status: 'ok',
            parts: [],
            needHours: 8,
            scoreSource: 'sparky',
            sparkyScore: 78,
            deviceScore: null,
            source: 'Health Connect',
          },
        })}
      />
    );
    expect(screen.getByText('Sparky score')).toBeTruthy();
  });
});

describe('DailyScoresDashboardCard', () => {
  const card = newDashboardCard('dailyScores');
  const props = {
    instanceId: card.id,
    size: { columnSpan: card.columnSpan, rowSpan: card.rowSpan },
    date: '2026-11-02',
    isConnected: true,
    settings: undefined,
  };
  it('draws nothing while there is no answer and no error', () => {
    jest.mocked(useDailyScores).mockReturnValue({
      scores: undefined,
      isLoading: true,
      isError: false,
    });
    render(<DailyScoresDashboardCard {...props} />);
    expect(screen.queryByTestId('daily-scores-dashboard-card')).toBeNull();
  });

  it('reports a failed first load', () => {
    jest.mocked(useDailyScores).mockReturnValue({
      scores: undefined,
      isLoading: false,
      isError: true,
    });
    render(<DailyScoresDashboardCard {...props} />);
    expect(screen.getByText('Could not load your daily scores.')).toBeTruthy();
  });

  it("shows the Dashboard's day and opens the details on it", async () => {
    jest.mocked(useDailyScores).mockReturnValue({
      scores: scores(),
      isLoading: false,
      isError: false,
    });
    const navigate = jest.fn();
    const host = (date: string) => (
      <DashboardCardHost
        card={card}
        date={date}
        isConnected
        navigation={{ navigate } as never}
      />
    );
    const view = await renderAsync(host('2026-11-01'));
    await view.rerenderAsync(host('2026-11-02'));
    expect(jest.mocked(useDailyScores)).toHaveBeenCalledWith(
      '2026-11-02',
      expect.any(Boolean)
    );
    fireEvent.press(screen.getByTestId('daily-scores-dashboard-card'));
    expect(navigate).toHaveBeenCalledWith('DailyScoresDetail', {
      date: '2026-11-02',
    });
  });

  it('refreshes active Daily Scores queries only when the card is eligible', async () => {
    const client = new QueryClient();
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    await refreshDashboardCards(
      [newDashboardCard('hydration')],
      props.date,
      client
    );
    expect(invalidate).not.toHaveBeenCalled();
    await refreshDashboardCards([card, card], props.date, client);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['dailyScores'],
      type: 'active',
    });
  });
});

it('renders both score card keys on the same day and opens the same detail from each', async () => {
  jest
    .mocked(useDailyScores)
    .mockReturnValue({ scores: scores(), isLoading: false, isError: false });
  jest
    .mocked(useDailyScoresRange)
    .mockReturnValue({ days: undefined, isLoading: false, isError: false });
  const date = '2026-11-02';
  const navigate = jest.fn();
  const navigation = { navigate };
  await renderAsync(
    <View>
      <DashboardCardHost
        card={newDashboardCard('dailyScores')}
        date={date}
        isConnected
        navigation={navigation}
      />
      <DashboardCardHost
        card={{
          ...newDashboardCard('dailyScoresV2'),
          settings: { showTitle: false, primary: 'sleep', days: '30' },
        }}
        date={date}
        isConnected
        navigation={navigation}
      />
    </View>
  );
  expect(screen.queryByText('Daily Scores (Resizable)')).toBeNull();
  expect(screen.getAllByText('84')).toHaveLength(2);
  expect(useDailyScoresRange).toHaveBeenCalledWith(date, 30, false);
  fireEvent.press(screen.getByTestId('daily-scores-dashboard-card'));
  fireEvent.press(
    screen.getByRole('button', { name: 'Daily Scores (Resizable)' })
  );
  expect(navigate.mock.calls).toEqual([
    ['DailyScoresDetail', { date }],
    ['DailyScoresDetail', { date }],
  ]);
});
