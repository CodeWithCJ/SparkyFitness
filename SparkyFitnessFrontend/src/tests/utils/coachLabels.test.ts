import type { TFunction } from 'i18next';
import { COACH_SIGNAL_KEYS } from '@workspace/shared';
import { becauseText, coachName } from '@/utils/coachLabels';
import en from '../../../public/locales/en/translation.json';

// Returns the default value, so the test reads the English wording.
const units: Record<string, string> = en.coaches.units;
const t = ((key: string, defaultValue?: string) =>
  units[key.replace('coaches.units.', '')] ??
  defaultValue ??
  key) as unknown as TFunction;

describe('coachLabels', () => {
  it('shows the numbers behind a message with their units', () => {
    expect(
      becauseText(t, [
        { signal: 'protein_pct_of_goal', value: 61, op: 'lt', threshold: 70 },
        { signal: 'hours_since_strength', value: 20, op: 'lte', threshold: 48 },
      ])
    ).toBe('protein_pct_of_goal: 61% · hours_since_strength: 20 h');
  });

  it('separates a number from a unit that is a word', () => {
    expect(
      becauseText(t, [
        { signal: 'symptom_days_last_7', value: 3, op: 'gte', threshold: 3 },
        { signal: 'sleep_minutes_vs_avg', value: -95, op: 'lt', threshold: 0 },
      ])
    ).toBe('symptom_days_last_7: 3 days · sleep_minutes_vs_avg: -95 min');
  });

  it('adds nothing after a number without a unit', () => {
    expect(
      becauseText(t, [
        { signal: 'stalled_lifts', value: 2, op: 'gte', threshold: 1 },
      ])
    ).toBe('stalled_lifts: 2');
  });

  it('names a custom coach by its own name and a built-in by its key', () => {
    expect(coachName(t, null, 'Race prep')).toBe('Race prep');
    expect(coachName(t, 'recovery', null)).toBe('recovery');
  });

  it('has an English name for every signal a rule can watch', () => {
    expect(Object.keys(en.coaches.signals).sort()).toEqual(
      [...COACH_SIGNAL_KEYS].sort()
    );
  });
});
