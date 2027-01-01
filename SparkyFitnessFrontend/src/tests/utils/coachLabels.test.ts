import type { TFunction } from 'i18next';
import { COACH_SIGNAL_KEYS } from '@workspace/shared';
import { becauseText, coachName, signalUnit } from '@/utils/coachLabels';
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

  it('ignores a translated unit for a signal that has none', () => {
    const translated = ((key: string) =>
      key.startsWith('coaches.units.') ? '数量' : key) as unknown as TFunction;
    expect(signalUnit(translated, 'new_prs_since_last_checkin')).toBe('');
    expect(signalUnit(translated, 'workout_is_strength')).toBe('');
    expect(signalUnit(translated, 'training_load_ratio')).toBe('');
    expect(signalUnit(translated, 'days_since_last_log')).toBe('数量');
  });

  it('looks up exactly the units English has, none of them empty', () => {
    const lookedUp = new Set<string>();
    const recorder = ((key: string) => {
      lookedUp.add(key.replace('coaches.units.', ''));
      return key;
    }) as unknown as TFunction;
    COACH_SIGNAL_KEYS.forEach((signal) => signalUnit(recorder, signal));
    expect([...lookedUp].sort()).toEqual(Object.keys(units).sort());
    expect(Object.values(units)).not.toContain('');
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
