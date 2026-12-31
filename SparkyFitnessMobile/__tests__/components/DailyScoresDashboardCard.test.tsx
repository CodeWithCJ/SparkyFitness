import React from 'react';
import {
  fireEvent,
  render,
  renderAsync,
  screen,
  within,
} from '@testing-library/react-native';
import type { DailyScoresResponse } from '@workspace/shared';
import DailyScoresDashboardCard, {
  DailyScoresView,
} from '../../src/components/dashboard/cards/dailyScores/DailyScoresDashboardCard';
import { Dimensions } from 'react-native';
import { useDailyScoresRange } from '../../src/hooks/useDailyScoresRange';
import { useDailyScores } from '../../src/hooks/useDailyScores';
import { useMorningRecovery } from '../../src/hooks/useMorningRecovery';
import { useTemperatureUnit } from '../../src/hooks/useTemperatureUnit';
import { RecoveryScoreMetrics } from '../../src/components/DailyScoreMetrics';
import { initializeI18n } from '../../src/localization/i18n';
import DashboardCardHost from '../../src/components/dashboard/DashboardCardHost';
import { newDashboardCard } from '../../src/utils/dashboardLayout';
import { refreshDashboardCards } from '../../src/utils/refreshDashboardCards';
import { QueryClient } from '@tanstack/react-query';

jest.mock('../../src/components/ProgressRing', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ size }: { size: number }) => (
      <View testID="progress-ring" style={{ width: size, height: size }} />
    ),
  };
});

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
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

jest.mock('../../src/hooks/useTemperatureUnit', () => ({
  useTemperatureUnit: jest.fn(() => 'celsius'),
}));

const legacyMorning = {
  isFuture: false,
  rows: undefined,
  isLoading: false,
  isError: false,
  dataUpdatedAt: 0,
  isUnsupported: true,
};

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
  it('does not pass off unsaved readings as the inputs of a legacy morning score', () => {
    const { toJSON } = render(
      <RecoveryScoreMetrics
        detailed
        day={{
          date: '2026-11-02',
          source: 'healthkit',
          score: 53,
          nightInputs: {
            wakeAt: '2026-11-02T06:00:00Z',
            sleepMinutes: 459,
            sleepGoalMinutes: 480,
            hrv: 55,
            rhr: 60,
            wrist: null,
            resp: null,
            spo2: null,
            dailyFallback: {},
          },
          morning: {
            state: 'fixed',
            score: 45,
            fixedAt: null,
            point: { source: 'healthkit' },
          },
        }}
      />
    );
    expect(toJSON()).toBeNull();
  });

  it('shows the three scores and leaves contributions in the breakdown', () => {
    render(<DailyScoresView scores={scores()} morning={legacyMorning} />);
    expect(screen.getByText('72')).toBeTruthy();
    expect(screen.getByText('55')).toBeTruthy();
    expect(screen.getByText('84')).toBeTruthy();
    expect(screen.getByText('7-night recovery')).toBeTruthy();
    expect(screen.getByText('Strain')).toBeTruthy();
    expect(screen.getByTestId('daily-score-card-sleep')).toBeTruthy();
    expect(screen.getByText('Restorative')).toBeTruthy();
    expect(screen.getByText('Oura')).toBeTruthy();
    expect(screen.getByText(/A guide, not a medical measurement/)).toBeTruthy();
    expect(
      screen.getByTestId('daily-score-card-sleep')
    ).toHaveAccessibilityValue({
      text: /Restorative.*Oura/,
    });
    expect(screen.getByText('Details')).toBeTruthy();
    expect(screen.queryByText('Cardio')).toBeNull();
    expect(screen.queryByText('40 pts')).toBeNull();
  });

  it('keeps the capped 7-night score on its own assessment scale', () => {
    const { recovery } = scores();
    render(
      <DailyScoresView
        scores={scores({
          recovery: {
            ...recovery,
            score: 69,
            readiness: {
              ...recovery.readiness,
              score: 69,
              level: 'moderate',
              warnings: ['respiration'],
            },
          },
        })}
        morning={legacyMorning}
      />
    );

    const card = screen.getByTestId('daily-score-card-recovery');
    expect(within(card).getByText('7-night recovery')).toBeTruthy();
    expect(within(card).getByText('69')).toBeTruthy();
    expect(within(card).getByText('Moderate 7-night score')).toBeTruthy();
    expect(within(card).queryByText(/^[1-5]\/5$/)).toBeNull();
    expect(card).toHaveAccessibilityValue({
      text: '69 out of 100, Moderate 7-night score',
    });
  });

  it('opens the detail screen when tapped', () => {
    const onPressDetails = jest.fn();
    render(
      <DailyScoresView
        scores={scores()}
        morning={legacyMorning}
        onPressDetails={onPressDetails}
      />
    );
    fireEvent.press(screen.getByTestId('daily-scores-open-details'));
    expect(onPressDetails).toHaveBeenCalledTimes(1);
  });

  it('says what is missing instead of drawing zeros', () => {
    render(
      <DailyScoresView
        morning={legacyMorning}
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

  it('uses the fixed morning value rather than the latest recalculation or weekly score', () => {
    render(
      <DailyScoresView
        scores={scores()}
        onPressDetails={jest.fn()}
        morning={{
          ...legacyMorning,
          dataUpdatedAt: 0,
          isUnsupported: false,
          rows: [
            {
              date: '2026-11-02',
              score: 53,
              morning: {
                state: 'fixed',
                score: 0,
                fixedAt: '2026-11-02T08:30:00Z',
              },
            },
          ],
        }}
      />
    );
    expect(screen.getByText('Morning recovery')).toBeTruthy();
    expect(screen.getByText('Rest up')).toBeTruthy();
    expect(screen.queryByText('Fixed')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Open Morning recovery details' })
        .props.accessibilityValue
    ).toEqual({ text: '0 out of 100, Rest up, Level 1 of 5' });
    expect(screen.getByText('0')).toBeTruthy();
    expect(screen.queryByText('53')).toBeNull();
    expect(screen.queryByText('72')).toBeNull();
  });

  it('shows only range indicators for saved vitals and keeps late readings in details', () => {
    const inputs = {
      wakeAt: '2026-11-02T06:00:00Z',
      hrv: 55,
      rhr: 60,
      wrist: 34.2,
      resp: 14.8,
      spo2: null,
      sleepMinutes: 459,
      sleepGoalMinutes: 480,
      ranges: { hrv: { low: 48, high: 63 }, rhr: { low: 52, high: 58 } },
    };
    render(
      <DailyScoresView
        scores={scores()}
        morning={{
          ...legacyMorning,
          dataUpdatedAt: 0,
          isUnsupported: false,
          rows: [
            {
              date: '2026-11-02',
              source: 'healthkit',
              score: 53,
              nightInputs: {
                ...inputs,
                hrv: 88,
                spo2: 96,
                dailyFallback: { spo2: { date: '2026-11-01' } },
              },
              morning: {
                state: 'fixed',
                score: 45,
                fixedAt: '2026-11-02T08:30:00Z',
                point: { source: 'healthkit', nightInputs: inputs },
              },
            },
          ],
        }}
      />
    );
    expect(screen.getByTestId('recovery-status-overview')).toBeTruthy();
    expect(screen.queryByText('55 ms')).toBeNull();
    expect(screen.queryByText('88 ms')).toBeNull();
    expect(screen.queryByText('60 bpm')).toBeNull();
    expect(
      screen.getByLabelText('HRV, 55 ms, In usual range, Level 3 of 5')
    ).toBeTruthy();
    expect(
      screen.getByLabelText(
        'Resting pulse, 60 bpm, Above usual range, Level 2 of 5'
      )
    ).toBeTruthy();
    expect(
      screen.getByLabelText(
        'Wrist temperature, 34.2 °C, Usual range unavailable'
      )
    ).toBeTruthy();
    expect(
      screen.getByLabelText(
        'Breathing rate, 14.8 / min, Usual range unavailable'
      )
    ).toBeTruthy();
    expect(screen.getByLabelText('Blood oxygen, not recorded')).toBeTruthy();
    expect(
      screen.getByLabelText(/^Time asleep, .*Below sleep goal, Level 3 of 5$/)
    ).toBeTruthy();
    expect(screen.queryByText(/^96% day average/)).toBeNull();
  });

  it('opens the details and maps all five vital levels to compact status badges', () => {
    const onOpen = jest.fn();
    render(
      <RecoveryScoreMetrics
        onOpen={onOpen}
        day={{
          date: '2026-11-02',
          score: 55,
          morning: { state: 'provisional', score: 55, fixedAt: null },
          nightInputs: {
            wakeAt: '2026-11-02T06:00:00Z',
            hrv: 64,
            rhr: 53,
            wrist: 34.2,
            resp: 14.8,
            spo2: 96,
            sleepMinutes: 480,
            sleepGoalMinutes: 480,
            ranges: {
              hrv: { low: 48, high: 63 },
              rhr: { low: 52, high: 58 },
              wrist: { low: 33.2, high: 33.8 },
              resp: { low: 12, high: 14 },
              spo2: { low: 94, high: 98 },
            },
          },
        }}
      />
    );

    for (const [label, status, icon] of [
      ['HRV', 'hrv-5', 'chevron-double-up'],
      ['RHR', 'rhr-4', 'chevron-up'],
      ['Resp.', 'resp-2', 'chevron-down'],
      ['SpO₂', 'spo2-3', 'checkmark'],
      ['Temp.', 'wrist-1', 'chevron-double-down'],
      ['Sleep', 'sleep-4', 'chevron-up'],
    ]) {
      expect(screen.getByText(label)).toBeTruthy();
      const badge = screen.getByTestId(`vital-status-${status}`);
      expect(within(badge).getByTestId(`icon-${icon}`)).toBeTruthy();
    }
    expect(screen.getByTestId('vital-status-resp-2').props.className).toContain(
      'bg-control'
    );
    expect(
      screen.getByTestId('vital-status-wrist-1').props.className
    ).toContain('bg-control');
    fireEvent.press(
      screen.getByRole('button', { name: 'Open vital measurements' })
    );
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('announces missing duration without implying the sleep goal was missed', () => {
    render(
      <RecoveryScoreMetrics
        day={{
          date: '2026-11-02',
          score: null,
          morning: { state: 'provisional', score: null, fixedAt: null },
          nightInputs: {
            wakeAt: '2026-11-02T06:00:00Z',
            hrv: 55,
            rhr: null,
            wrist: null,
            resp: null,
            spo2: null,
            sleepMinutes: null,
          },
        }}
      />
    );
    expect(screen.getByLabelText('Time asleep, not recorded')).toBeTruthy();
    expect(screen.queryByLabelText(/Below sleep goal/)).toBeNull();
  });

  it('opens the score selected on the dashboard', () => {
    const onPressDetails = jest.fn();
    render(
      <DailyScoresView
        scores={scores()}
        morning={legacyMorning}
        onPressDetails={onPressDetails}
      />
    );
    fireEvent.press(screen.getByRole('button', { name: 'Open Sleep details' }));
    fireEvent.press(
      screen.getByRole('button', { name: 'Open Strain details' })
    );
    expect(onPressDetails.mock.calls).toEqual([['sleep'], ['strain']]);
  });

  it('keeps recovery open when the morning endpoint has no score', () => {
    render(
      <DailyScoresView
        scores={scores()}
        morning={{
          ...legacyMorning,
          dataUpdatedAt: 0,
          isUnsupported: false,
          rows: [
            {
              date: '2026-11-02',
              score: null,
              morning: { state: 'provisional', score: null, fixedAt: null },
            },
          ],
        }}
      />
    );
    expect(screen.getByText('Awaiting data')).toBeTruthy();
    expect(screen.queryByText('Morning inputs')).toBeNull();
    expect(screen.queryByText('72')).toBeNull();
    expect(screen.getByText('55')).toBeTruthy();
    expect(screen.getByText('84')).toBeTruthy();
  });

  it('shows a provisional score alongside its recovery assessment', () => {
    render(
      <DailyScoresView
        scores={scores()}
        morning={{
          ...legacyMorning,
          dataUpdatedAt: 0,
          isUnsupported: false,
          rows: [
            {
              date: '2026-11-02',
              score: 81,
              morning: { state: 'provisional', score: 81, fixedAt: null },
            },
          ],
        }}
        onPressDetails={jest.fn()}
      />
    );
    expect(screen.getByText('Ready to go · Provisional')).toBeTruthy();
    expect(
      screen.getByTestId('daily-score-card-recovery')
    ).toHaveAccessibilityValue({
      text: /Ready to go · Provisional/,
    });
  });

  it('lets recovery scores follow large text settings and grows the ring', () => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 360,
      height: 800,
      scale: 2,
      fontScale: 2.5,
    });
    try {
      render(<DailyScoresView scores={scores()} morning={legacyMorning} />);
      const card = within(screen.getByTestId('daily-score-card-recovery'));
      expect(card.getByText('72').props.maxFontSizeMultiplier).toBeUndefined();
      expect(card.getByTestId('progress-ring')).toHaveStyle({
        width: 135,
        height: 135,
      });
    } finally {
      dimensions.mockRestore();
    }
  });

  it.each([
    ['historical', 'learning', 'Learning'],
    ['provisional', 'learning', 'Learning'],
  ] as const)(
    'keeps %s recovery in learning when no weekly score exists',
    (state, status, label) => {
      render(
        <DailyScoresView
          scores={scores({
            recovery: {
              score: null,
              status: 'learning',
              readiness: {
                score: null,
                level: 'noData',
                factors: {},
                weakest: null,
              },
            },
          })}
          morning={{
            ...legacyMorning,
            dataUpdatedAt: 0,
            isUnsupported: false,
            rows: [
              {
                date: '2026-11-02',
                score: null,
                status,
                morning: { state, score: null, fixedAt: null },
              },
            ],
          }}
        />
      );
      expect(screen.getByText(label)).toBeTruthy();
    }
  );

  it.each([
    {
      status: 'noData',
      source: 'Withings',
      missing: ['hrv'],
      referenceNights: 0,
    },
    {
      status: 'learning',
      source: 'healthkit',
      missing: ['reference'],
      referenceNights: 20,
    },
  ] as const)(
    'shows the 7-night score when morning recovery cannot score $source',
    (night) => {
      const { recovery } = scores();
      render(
        <DailyScoresView
          scores={scores(
            night.source === 'Withings'
              ? {
                  recovery: {
                    ...recovery,
                    readiness: {
                      ...recovery.readiness,
                      factors: { restingHeartRate: 80 },
                    },
                  },
                }
              : {}
          )}
          morning={{
            ...legacyMorning,
            dataUpdatedAt: 0,
            isUnsupported: false,
            rows: [
              {
                ...night,
                missing: [...night.missing],
                date: '2026-11-02',
                score: null,
                nightInputs: {
                  wakeAt: '2026-11-02T06:00:00Z',
                  sleepMinutes: 459,
                  sleepGoalMinutes: 480,
                  hrv: night.status === 'learning' ? 55 : null,
                  rhr: 60,
                  wrist: null,
                  resp: null,
                  spo2: null,
                },
                morning: { state: 'provisional', score: null, fixedAt: null },
              },
            ],
          }}
        />
      );
      const card = within(screen.getByTestId('daily-score-card-recovery'));
      expect(card.getByText('72')).toBeTruthy();
      expect(card.getByText('7-night recovery')).toBeTruthy();
      expect(card.queryByText('Morning recovery')).toBeNull();
      expect(
        screen.getByText(
          night.status === 'learning'
            ? 'Morning recovery is still building your baseline.'
            : 'Morning recovery needs HRV and resting heart rate.'
        )
      ).toBeTruthy();
      expect(screen.getByText('Vitals')).toBeTruthy();
    }
  );

  it('shows the 7-night score for a past day without a recorded night', () => {
    render(
      <DailyScoresView
        scores={scores()}
        morning={{
          ...legacyMorning,
          dataUpdatedAt: 0,
          isUnsupported: false,
          rows: [
            {
              date: '2026-11-02',
              score: null,
              status: 'noData',
              source: null,
              missing: ['sleep', 'hrv', 'rhr'],
              morning: { state: 'historical', score: null, fixedAt: null },
            },
          ],
        }}
      />
    );

    const card = within(screen.getByTestId('daily-score-card-recovery'));
    expect(card.getByText('7-night recovery')).toBeTruthy();
    expect(card.getByText('72')).toBeTruthy();
    expect(card.getByText('High 7-night score')).toBeTruthy();
    expect(
      screen.queryByText('Morning recovery needs HRV and resting heart rate.')
    ).toBeNull();
  });

  it('waits for morning sync when no sleep source has arrived', () => {
    render(
      <DailyScoresView
        scores={scores()}
        morning={{
          ...legacyMorning,
          dataUpdatedAt: 0,
          isUnsupported: false,
          rows: [
            {
              date: '2026-11-02',
              score: null,
              status: 'noData',
              source: null,
              missing: ['sleep', 'hrv', 'rhr'],
              morning: { state: 'provisional', score: null, fixedAt: null },
            },
          ],
        }}
      />
    );
    expect(screen.getByText('Awaiting data')).toBeTruthy();
    expect(screen.queryByText('72')).toBeNull();
  });

  it.each([
    ['garmin', true],
    ['oura', false],
  ])(
    'shows the skin temperature difference only for the saved source (%s)',
    (source, shown) => {
      render(
        <RecoveryScoreMetrics
          detailed
          day={{
            date: '2026-11-02',
            source,
            score: 45,
            skinTempDeviationC: 0.5,
            morning: {
              state: 'fixed',
              score: 45,
              fixedAt: null,
              point: {
                source: 'garmin',
                nightInputs: {
                  wakeAt: '2026-11-02T06:00:00Z',
                  sleepMinutes: 459,
                  hrv: 55,
                  rhr: 60,
                  wrist: null,
                  resp: 14,
                  spo2: 96,
                },
              },
            },
          }}
        />
      );
      expect(screen.queryByText('+0.5 °C') !== null).toBe(shown);
      expect(screen.queryByText('Compared with your usual') !== null).toBe(
        shown
      );
    }
  );

  it.each([0.04, -0.04])(
    'shows a skin temperature difference that rounds to zero without a sign (%s)',
    (skinTempDeviationC) => {
      render(
        <RecoveryScoreMetrics
          detailed
          day={{
            date: '2026-11-02',
            source: 'garmin',
            score: 45,
            skinTempDeviationC,
            morning: {
              state: 'fixed',
              score: 45,
              fixedAt: null,
              point: {
                source: 'garmin',
                nightInputs: {
                  wakeAt: '2026-11-02T06:00:00Z',
                  sleepMinutes: 459,
                  hrv: 55,
                  rhr: 60,
                  wrist: null,
                  resp: 14,
                  spo2: 96,
                },
              },
            },
          }}
        />
      );
      expect(screen.getByText('0 °C')).toBeTruthy();
      expect(screen.queryByText('+0 °C')).toBeNull();
      expect(screen.queryByText('-0 °C')).toBeNull();
    }
  );

  it('uses the temperature preference for both saved wrist measurements and their reference', () => {
    jest.mocked(useTemperatureUnit).mockReturnValueOnce('fahrenheit');
    render(
      <RecoveryScoreMetrics
        detailed
        day={{
          date: '2026-11-02',
          source: 'healthkit',
          score: 45,
          morning: {
            state: 'fixed',
            score: 45,
            fixedAt: null,
            point: {
              source: 'healthkit',
              nightInputs: {
                wakeAt: '2026-11-02T06:00:00Z',
                sleepMinutes: 459,
                hrv: 55,
                rhr: 60,
                wrist: 34.2,
                resp: null,
                spo2: null,
                ranges: { wrist: { low: 33.2, high: 33.8 } },
              },
            },
          },
        }}
      />
    );
    expect(screen.getByText('93.6 °F')).toBeTruthy();
    expect(screen.getByText('91.8 °F – 92.8 °F')).toBeTruthy();
    expect(screen.getByText('Above usual range')).toBeTruthy();
  });

  it('shows the labelled 7-night score when the morning request fails', () => {
    render(
      <DailyScoresView
        scores={scores()}
        morning={{ ...legacyMorning, isUnsupported: false, isError: true }}
      />
    );
    const card = within(screen.getByTestId('daily-score-card-recovery'));
    expect(card.getByText('7-night recovery')).toBeTruthy();
    expect(card.getByText('72')).toBeTruthy();
    expect(card.getByText('High 7-night score')).toBeTruthy();
    expect(card.queryByText('Morning recovery')).toBeNull();
  });

  it('does not infer missing biometrics when refreshing a pending morning fails', () => {
    render(
      <DailyScoresView
        scores={scores()}
        morning={{
          ...legacyMorning,
          dataUpdatedAt: 0,
          isUnsupported: false,
          isError: true,
          rows: [
            {
              date: '2026-11-02',
              score: null,
              status: 'noData',
              source: null,
              missing: [],
              morning: { state: 'provisional', score: null, fixedAt: null },
            },
          ],
        }}
      />
    );
    expect(screen.getByText('7-night recovery')).toBeTruthy();
    expect(screen.getByText('72')).toBeTruthy();
    expect(
      screen.queryByText('Morning recovery needs HRV and resting heart rate.')
    ).toBeNull();
  });

  it('reports a morning request failure when neither score is available', () => {
    const { recovery } = scores();
    render(
      <DailyScoresView
        scores={scores({ recovery: { ...recovery, score: null } })}
        morning={{ ...legacyMorning, isUnsupported: false, isError: true }}
      />
    );
    expect(screen.getByText('Morning recovery unavailable')).toBeTruthy();
    expect(screen.queryByText('7-night recovery')).toBeNull();
  });

  it('keeps a cached morning score if its refresh fails', () => {
    render(
      <DailyScoresView
        scores={scores()}
        morning={{
          ...legacyMorning,
          dataUpdatedAt: 0,
          isUnsupported: false,
          isError: true,
          rows: [
            {
              date: '2026-11-02',
              score: 81,
              morning: { state: 'fixed', score: 81, fixedAt: null },
            },
          ],
        }}
      />
    );
    const card = within(screen.getByTestId('daily-score-card-recovery'));
    expect(card.getByText('81')).toBeTruthy();
    expect(card.queryByText('7-night recovery')).toBeNull();
  });

  it('labels the sleep assessment when Sparky supplies the score', () => {
    render(
      <DailyScoresView
        morning={legacyMorning}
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
    expect(screen.getByText('Solid night')).toBeTruthy();
    expect(screen.getByText('Sparky score')).toBeTruthy();
  });
});

beforeEach(() => {
  jest.mocked(useMorningRecovery).mockReturnValue(legacyMorning);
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
  it('holds its place with empty rings while the first answer loads', () => {
    jest.mocked(useDailyScores).mockReturnValue({
      scores: undefined,
      isLoading: true,
      isError: false,
    });
    render(<DailyScoresDashboardCard {...props} />);
    const placeholder = screen.getByTestId(
      'daily-scores-dashboard-card-loading'
    );
    expect(placeholder).toHaveAccessibleName('Daily Scores, Loading...');
    expect(within(placeholder).getByText('Recovery')).toBeTruthy();
    expect(within(placeholder).getByText('Strain')).toBeTruthy();
    expect(within(placeholder).getByText('Sleep')).toBeTruthy();
    // No score is claimed before there is one.
    expect(within(placeholder).queryByText('–')).toBeNull();
    expect(screen.queryByTestId('daily-scores-dashboard-card')).toBeNull();
  });

  it('draws nothing when it is not loading and has no answer', () => {
    jest.mocked(useDailyScores).mockReturnValue({
      scores: undefined,
      isLoading: false,
      isError: false,
    });
    render(<DailyScoresDashboardCard {...props} />);
    expect(
      screen.queryByTestId('daily-scores-dashboard-card-loading')
    ).toBeNull();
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

  it('uses the seven-night recovery on a future Dashboard date', () => {
    const date = '2026-11-03';
    jest.mocked(useDailyScores).mockReturnValue({
      scores: scores({ date }),
      isLoading: false,
      isError: false,
    });
    jest.mocked(useMorningRecovery).mockReturnValue({
      ...legacyMorning,
      isFuture: true,
      dataUpdatedAt: 0,
      isUnsupported: false,
      rows: [
        {
          date,
          source: 'healthkit',
          score: 53,
          morning: {
            state: 'fixed',
            score: 45,
            fixedAt: null,
            point: {
              source: 'healthkit',
              nightInputs: {
                wakeAt: '2026-11-03T06:00:00Z',
                hrv: 55,
                rhr: 60,
                wrist: null,
                resp: null,
                spo2: null,
                sleepMinutes: 459,
                sleepGoalMinutes: 480,
              },
            },
          },
        },
      ],
    });

    render(<DailyScoresDashboardCard {...props} date={date} />);

    expect(useMorningRecovery).toHaveBeenCalledWith(
      date,
      7,
      expect.any(Boolean)
    );
    expect(screen.getByText('7-night recovery')).toBeTruthy();
    expect(screen.getByText('72')).toBeTruthy();
    expect(screen.queryByText('Awaiting data')).toBeNull();
    expect(screen.queryByTestId('recovery-status-overview')).toBeNull();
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
    fireEvent.press(screen.getByTestId('daily-scores-open-details'));
    expect(navigate).toHaveBeenCalledWith('DailyScoresDetail', {
      date: '2026-11-02',
    });
    fireEvent.press(screen.getByTestId('daily-score-card-recovery'));
    expect(navigate).toHaveBeenLastCalledWith('DailyScoresDetail', {
      date: '2026-11-02',
      initialTab: 'recovery',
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

it('resizes the same Daily Scores card to show a selected score and trend', async () => {
  jest
    .mocked(useDailyScores)
    .mockReturnValue({ scores: scores(), isLoading: false, isError: false });
  jest
    .mocked(useDailyScoresRange)
    .mockReturnValue({ days: undefined, isLoading: false, isError: false });
  const date = '2026-11-02';
  const navigate = jest.fn();
  const card = newDashboardCard('dailyScores');
  const host = (instance: typeof card) => (
    <DashboardCardHost
      card={instance}
      date={date}
      isConnected
      navigation={{ navigate }}
    />
  );
  const view = await renderAsync(host(card));
  expect(screen.getByTestId('daily-scores-dashboard-card')).toBeOnTheScreen();

  await view.rerenderAsync(
    host({
      ...card,
      columnSpan: 2,
      rowSpan: 3,
      settings: { showTitle: false, primary: 'sleep', days: '30' },
    })
  );
  expect(screen.queryByTestId('daily-scores-dashboard-card')).toBeNull();
  expect(screen.getByText('84')).toBeOnTheScreen();
  expect(useDailyScoresRange).toHaveBeenCalledWith(date, 30, true);
  fireEvent.press(screen.getByRole('button', { name: 'Daily Scores' }));
  expect(navigate).toHaveBeenCalledWith('DailyScoresDetail', { date });
});
