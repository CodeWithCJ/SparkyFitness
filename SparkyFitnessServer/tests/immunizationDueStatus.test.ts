import { describe, expect, it } from 'vitest';
import {
  IMMUNIZATION_DUE_SOON_DAYS,
  immunizationDueStatus,
  immunizationsWithOpenDueDates,
} from '@workspace/shared';

describe('immunizationDueStatus', () => {
  const today = '2026-11-28';

  it('has nothing due without a date', () => {
    expect(immunizationDueStatus(null, today)).toBe('none');
    expect(immunizationDueStatus(undefined, today)).toBe('none');
  });

  it('calls a past date overdue and today due soon', () => {
    expect(immunizationDueStatus('2026-11-27', today)).toBe('overdue');
    expect(immunizationDueStatus('2026-11-28', today)).toBe('due_soon');
  });

  it('is due soon through the last day of the window, then upcoming', () => {
    expect(IMMUNIZATION_DUE_SOON_DAYS).toBe(30);
    expect(immunizationDueStatus('2026-12-28', today)).toBe('due_soon');
    expect(immunizationDueStatus('2026-12-29', today)).toBe('upcoming');
  });
});

describe('immunizationsWithOpenDueDates', () => {
  const row = (vaccine_name: string, administered_on: string) => ({
    vaccine_name,
    administered_on,
  });

  it('drops a row once a later dose of the vaccine is on record', () => {
    const first = row('Hepatitis B', '2026-01-01');
    const second = row('Hepatitis B', '2026-02-01');
    expect(immunizationsWithOpenDueDates([second, first])).toEqual([second]);
  });

  it('keeps both of a same-day pair', () => {
    const a = row('MMR', '2026-03-01');
    const b = row('MMR', '2026-03-01');
    expect(immunizationsWithOpenDueDates([a, b])).toEqual([a, b]);
  });

  it('compares names ignoring case and surrounding spaces', () => {
    const old = row('tdap', '2025-01-01');
    const latest = row('  Tdap ', '2026-01-01');
    expect(immunizationsWithOpenDueDates([latest, old])).toEqual([latest]);
  });

  it('leaves a different vaccine unaffected', () => {
    const flu = row('Influenza', '2025-10-01');
    const tdap = row('Tdap', '2026-01-01');
    expect(immunizationsWithOpenDueDates([tdap, flu])).toEqual([tdap, flu]);
  });
});
