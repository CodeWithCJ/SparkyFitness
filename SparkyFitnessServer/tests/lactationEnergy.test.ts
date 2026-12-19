import { describe, expect, it } from 'vitest';
import {
  addMonths,
  isMeasuredExpenditureGoal,
  lactationEnergy,
  type LactationEnergyInput,
} from '@workspace/shared';

const energy = (input: Partial<LactationEnergyInput> = {}) =>
  lactationEnergy({
    day: '2026-12-14',
    mode: 'exclusive',
    babyBirthDate: '2026-10-14',
    overrideKcal: null,
    expenditureMeasured: false,
    ...input,
  });

describe('lactationEnergy', () => {
  it('adds 500 kcal in the first six months', () => {
    expect(energy()).toEqual({
      status: 'added',
      calculatedKcal: 500,
      addedKcal: 500,
      source: 'calculated',
      stage: 'months0to6',
    });
  });

  it('halves mixed feeding and uses 400 kcal from six months', () => {
    expect(
      energy({ mode: 'partial', babyBirthDate: '2026-04-14' }).addedKcal
    ).toBe(200);
  });

  it('adds nothing from twelve months', () => {
    expect(energy({ babyBirthDate: '2025-11-14' })).toMatchObject({
      status: 'ended',
      addedKcal: 0,
    });
  });

  it('uses the own number instead, at any age', () => {
    expect(energy({ overrideKcal: 350 })).toMatchObject({
      addedKcal: 350,
      source: 'override',
    });
    expect(
      energy({ babyBirthDate: '2025-11-14', overrideKcal: 350 }).addedKcal
    ).toBe(350);
  });

  it('adds nothing on measured expenditure days, own number included', () => {
    for (const overrideKcal of [null, 350]) {
      expect(energy({ expenditureMeasured: true, overrideKcal })).toMatchObject(
        { status: 'included_in_measured', addedKcal: 0 }
      );
    }
  });

  it('steps down by itself after the sixth month', () => {
    const babyBirthDate = '2026-06-20';
    expect(energy({ day: '2026-12-19', babyBirthDate }).addedKcal).toBe(500);
    expect(energy({ day: '2026-12-20', babyBirthDate }).addedKcal).toBe(400);
  });

  it('handles month ends and a 29 February birth', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2028-02-29', 12)).toBe('2029-02-28');
    expect(
      energy({ day: '2027-02-28', babyBirthDate: '2026-08-31' }).stage
    ).toBe('months6to12');
  });

  it('needs a birth date', () => {
    expect(energy({ babyBirthDate: null })).toMatchObject({
      status: 'needs_birth_date',
      addedKcal: 0,
    });
  });

  it.each([
    { day: '2026-10-01' },
    { mode: 'off' as const },
    { mode: 'nonsense' },
    { babyBirthDate: '2026-02-30' },
    { day: 'today' },
  ])('is off for %j', (input) => {
    expect(energy(input)).toMatchObject({ status: 'off', addedKcal: 0 });
  });

  it('ignores an own number out of range', () => {
    expect(energy({ overrideKcal: Number.NaN }).addedKcal).toBe(500);
    expect(energy({ overrideKcal: 5000 }).addedKcal).toBe(500);
  });
});

describe('isMeasuredExpenditureGoal', () => {
  const mature = { tdee: 2400, isFallback: false, daysOfData: 30 };

  it.each([
    ['adaptive', 'manual', mature, true],
    ['dynamic', 'adaptive', mature, true],
    ['dynamic', 'manual', mature, false],
    ['adaptive', 'manual', { ...mature, isFallback: true }, false],
    ['adaptive', 'manual', { ...mature, daysOfData: 1 }, false],
  ] as const)(
    '%s / %s with %j is %s',
    (adjustmentMode, calculationMethod, data, expected) => {
      expect(
        isMeasuredExpenditureGoal({
          adjustmentMode,
          calculationMethod,
          ...data,
        })
      ).toBe(expected);
    }
  );
});
