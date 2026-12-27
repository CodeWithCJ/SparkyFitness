import React from 'react';
import { render, screen } from '@testing-library/react-native';
import type {
  FitnessFatigue,
  Readiness,
  FitnessFatigueResponse,
} from '@workspace/shared';
import FitnessFatigueCard from '../../src/components/exerciseStats/FitnessFatigueCard';
import { initializeI18n } from '../../src/localization/i18n';

const points = Array.from({ length: 40 }, (_, i) => ({
  day: `2026-09-${String((i % 28) + 1).padStart(2, '0')}-${i}`,
  load: 50,
  fitness: 40,
  fatigue: 30,
  form: i % 2 === 0 ? 10 : -10,
}));

const response = (
  readiness: Partial<Readiness> = {},
  fitnessFatigue: Partial<FitnessFatigue> = {}
): FitnessFatigueResponse => ({
  fitnessFatigue: {
    points,
    today: points[points.length - 1] ?? null,
    status: 'fresh',
    ...fitnessFatigue,
  },
  readiness: {
    score: 82,
    level: 'high',
    factors: { hrv: 90, sleep: 75 },
    weakest: null,
    ...readiness,
  },
});

beforeAll(async () => {
  await initializeI18n('en');
});

test('shows the score, its verdict, the factors and the last four weeks of form', () => {
  render(
    <FitnessFatigueCard data={response()} isLoading={false} isError={false} />
  );
  expect(screen.getByText('82')).toBeTruthy();
  expect(screen.getByText('7-night recovery and form')).toBeTruthy();
  expect(screen.getByText('High 7-night score')).toBeTruthy();
  expect(screen.queryByText(/Ready for a hard session/)).toBeNull();
  expect(screen.getByText('HRV')).toBeTruthy();
  expect(screen.getByText('Sleep')).toBeTruthy();
  expect(screen.getByText(/not a medical measurement/)).toBeTruthy();
  expect(screen.getAllByTestId('form-bar')).toHaveLength(28);
  expect(screen.getByText(/Fresh:/)).toBeTruthy();
});

test('describes a low seven-night score without a daily training recommendation', () => {
  render(
    <FitnessFatigueCard
      data={response(
        { score: 30, level: 'low', weakest: 'sleep' },
        { status: 'tired' }
      )}
      isLoading={false}
      isError={false}
    />
  );
  expect(screen.getByText('Low 7-night score')).toBeTruthy();
  expect(screen.queryByText(/easy day or rest/)).toBeNull();
  expect(screen.getByText(/Tired:/)).toBeTruthy();
});

test('asks for a watch or ring when there is no HRV or resting heart rate', () => {
  render(
    <FitnessFatigueCard
      data={response(
        { score: null, level: 'noData', factors: { sleep: 90 } },
        { points: [], today: null, status: 'noData' }
      )}
      isLoading={false}
      isError={false}
    />
  );
  expect(screen.getByText('–')).toBeTruthy();
  expect(screen.getByText(/needs overnight HRV/)).toBeTruthy();
  expect(screen.queryAllByTestId('form-bar')).toHaveLength(0);
});

test('says it is learning the usual range and lists the learning measure', () => {
  render(
    <FitnessFatigueCard
      data={response({
        score: null,
        level: 'noData',
        factors: {},
        learning: ['hrv'],
        vitals: {
          hrv: { current: 52, baseline: 60, nights: 9, recentNights: 4 },
        },
      })}
      isLoading={false}
      isError={false}
    />
  );
  expect(screen.getByText(/Learning your usual range/)).toBeTruthy();
  expect(screen.getByText('Learning')).toBeTruthy();
  expect(
    screen.getByText(
      '52 ms over the last 4 nights; your usual so far is 60 ms (from 9 nights)'
    )
  ).toBeTruthy();
});

test('explains a warning cap and the overreaching pattern', () => {
  render(
    <FitnessFatigueCard
      data={response({
        score: 69,
        level: 'moderate',
        warnings: ['skinTemperature', 'respiration'],
        overreachingPattern: true,
      })}
      isLoading={false}
      isError={false}
    />
  );
  expect(
    screen.getByText(/two nights running.*it is not a diagnosis/)
  ).toBeTruthy();
  expect(
    screen.getByText(/breathing rate.*it is not a diagnosis/)
  ).toBeTruthy();
  expect(screen.getByText(/sign of overreaching/)).toBeTruthy();
});

test('reports a failed load', () => {
  render(
    <FitnessFatigueCard data={undefined} isLoading={false} isError={true} />
  );
  expect(screen.getByText('Could not load your readiness.')).toBeTruthy();
});

test('shows the 7-night HRV against the usual range and last night, and nothing without it', () => {
  const { rerender } = render(
    <FitnessFatigueCard
      data={response({
        factors: { hrv: 0 },
        vitals: {
          hrv: {
            current: 41,
            baseline: 68,
            nights: 40,
            recentNights: 6,
            lastNight: 38,
            usualLow: 64.7,
            usualHigh: 71.5,
          },
        },
      })}
      isLoading={false}
      isError={false}
    />
  );
  expect(
    screen.getByText(
      '41 ms over the last 6 nights; your usual is 64.7 to 71.5 ms (from 40 nights) · last night 38 ms'
    )
  ).toBeTruthy();

  rerender(
    <FitnessFatigueCard
      data={response({ factors: { hrv: 0 } })}
      isLoading={false}
      isError={false}
    />
  );
  expect(screen.queryByText(/ms over the last/)).toBeNull();
});

test('still lists training form from an older server that scores it', () => {
  render(
    <FitnessFatigueCard
      data={response({ factors: { form: 90, sleep: 75 } })}
      isLoading={false}
      isError={false}
    />
  );
  expect(screen.getByText('Training form')).toBeTruthy();
});
