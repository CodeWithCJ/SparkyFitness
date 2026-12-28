import type { TFunction } from 'i18next';
import en from '../../src/localization/locales/en/translation.json';
import { becauseText } from '../../src/utils/coachLabels';

// Reads the English catalog, so the test sees what the app shows.
const t = ((key: string, options?: { defaultValue?: string }) => {
  const text = key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      en
    );
  return typeof text === 'string' ? text : options?.defaultValue;
}) as unknown as TFunction;

describe('becauseText', () => {
  it('separates a number from a unit that is a word', () => {
    expect(
      becauseText(t, [
        { signal: 'symptom_days_last_7', value: 3, op: 'gte', threshold: 3 },
        { signal: 'hours_since_strength', value: 20, op: 'lte', threshold: 48 },
        { signal: 'sleep_minutes_vs_avg', value: -95, op: 'lt', threshold: 0 },
      ])
    ).toBe(
      'Symptom days (last 7 days): 3 days · Hours since a strength workout: 20 h · Sleep against your usual: -95 min'
    );
  });

  it('keeps the percent sign on the number', () => {
    expect(
      becauseText(t, [
        { signal: 'steps_pct_of_goal', value: 30, op: 'lt', threshold: 50 },
      ])
    ).toBe('Steps (% of goal): 30%');
  });

  it('adds nothing after a number without a unit or a word', () => {
    expect(
      becauseText(t, [
        { signal: 'stalled_lifts', value: 2, op: 'gte', threshold: 1 },
        {
          signal: 'weight_trend_direction',
          value: 'away',
          op: 'eq',
          threshold: 'away',
        },
      ])
    ).toBe(
      'Lifts that stopped progressing: 2 · Weight trend: away from your goal'
    );
  });
});
