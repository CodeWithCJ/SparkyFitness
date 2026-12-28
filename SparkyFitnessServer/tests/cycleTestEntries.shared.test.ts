import { describe, expect, it } from 'vitest';
import { parseTcRatio, pregnancyPrefillFromTest } from '@workspace/shared';

describe('parseTcRatio', () => {
  it.each([
    ['', null],
    ['1.2', 1.2],
    ['0,456', 0.46],
    ['.5', 0.5],
    ['10', 10],
    ['10.01', undefined],
    ['-1', undefined],
    ['abc', undefined],
  ])('reads %j', (text, expected) => {
    expect(parseTcRatio(text)).toBe(expected);
  });
});

describe('pregnancyPrefillFromTest', () => {
  const base = {
    testDay: '2026-03-28',
    ovulationDay: '2026-03-15',
    cycleStart: '2026-03-01',
  };

  it('uses the estimated ovulation as the conception date', () => {
    expect(pregnancyPrefillFromTest(base)).toEqual({
      basis: 'conception',
      date: '2026-03-15',
    });
  });

  it('falls back to the cycle start without a usable ovulation day', () => {
    expect(
      pregnancyPrefillFromTest({ ...base, ovulationDay: '2026-04-02' })
    ).toEqual({ basis: 'lmp', date: '2026-03-01' });
  });

  it('gives nothing without any date', () => {
    expect(
      pregnancyPrefillFromTest({
        ...base,
        ovulationDay: null,
        cycleStart: null,
      })
    ).toBeNull();
  });
});
