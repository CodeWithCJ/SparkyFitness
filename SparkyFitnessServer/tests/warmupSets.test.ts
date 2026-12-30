import { describe, expect, it } from 'vitest';
import {
  calculateWarmupSets,
  DEFAULT_WARMUP_METHOD,
  findWarmupBaseIndex,
  normalizeWarmupMethod,
  presetInventory,
  scaleSavedWarmupKg,
  usesDumbbells,
  warmupBarWeightKg,
} from '@workspace/shared';

const KG_PER_LB = 0.45359237;
/** Stored kg back in pounds, to one decimal, as the app shows it. */
const inLbs = (kg: number) => Math.round((kg / KG_PER_LB) * 10) / 10;

describe('calculateWarmupSets', () => {
  it('follows the default 40% x 5, 60% x 5, 80% x 3 in kilograms', () => {
    // 100 kg, rounded to 2.5: 40, 60, 80
    expect(calculateWarmupSets(100, 'kg')).toEqual([
      { weightKg: 40, reps: 5 },
      { weightKg: 60, reps: 5 },
      { weightKg: 80, reps: 3 },
    ]);
  });

  it('rounds each step to the increment', () => {
    // 82.5 kg: 33 -> 32.5, 49.5 -> 50, 66 -> 65
    expect(calculateWarmupSets(82.5, 'kg').map((s) => s.weightKg)).toEqual([
      32.5, 50, 65,
    ]);
    // A 1.25 kg step: 33 -> 32.5, 49.5 -> 50, 66 -> 66.25
    expect(
      calculateWarmupSets(82.5, 'kg', { increment: 1.25 }).map(
        (s) => s.weightKg
      )
    ).toEqual([32.5, 50, 66.25]);
  });

  it('works in pounds and returns kilograms', () => {
    // 225 lb at a 5 lb step: 90, 135, 180
    const sets = calculateWarmupSets(225 * 0.45359237, 'lbs');
    expect(sets.map((s) => s.reps)).toEqual([5, 5, 3]);
    expect(sets.map((s) => Math.round(s.weightKg / 0.45359237))).toEqual([
      90, 135, 180,
    ]);
  });

  it('follows a custom method and a custom increment', () => {
    // 100 kg at 2 kg dumbbell steps: 50 -> 50, 70 -> 70, 90 -> 90
    expect(
      calculateWarmupSets(100, 'kg', {
        method: [
          { percent: 50, reps: 8 },
          { percent: 75, reps: 4 },
        ],
        increment: 2,
      })
    ).toEqual([
      { weightKg: 50, reps: 8 },
      { weightKg: 76, reps: 4 },
    ]);
  });

  it('drops steps that would not climb, so a light weight gets a shorter ramp', () => {
    // 10 kg: 4 -> 5, 6 -> 5 (not above), 8 -> 7.5 -> rounds to 7.5
    expect(calculateWarmupSets(10, 'kg').map((s) => s.weightKg)).toEqual([
      5, 7.5,
    ]);
  });

  it('never leaves a step at or above the working weight', () => {
    for (const w of [3, 5, 7.5, 22.5, 27.5, 40, 62.5, 140, 200]) {
      const sets = calculateWarmupSets(w, 'kg');
      expect(sets.every((s) => s.weightKg < w && s.weightKg > 0)).toBe(true);
      const weights = sets.map((s) => s.weightKg);
      expect([...weights].sort((a, b) => a - b)).toEqual(weights);
    }
  });

  it('gives nothing for a missing or invalid weight', () => {
    expect(calculateWarmupSets(0, 'kg')).toEqual([]);
    expect(calculateWarmupSets(-5, 'kg')).toEqual([]);
    expect(calculateWarmupSets(Number.NaN, 'kg')).toEqual([]);
  });
});

describe('calculateWarmupSets with an empty bar', () => {
  it("raises a light working weight's first steps to the bar and merges them (kg)", () => {
    // 35 kg bench: without a bar 15, 20, 27.5. With a 20 kg bar the 15 and
    // the 20 both become the bar, which is kept once with the first reps.
    expect(calculateWarmupSets(35, 'kg')).toEqual([
      { weightKg: 15, reps: 5 },
      { weightKg: 20, reps: 5 },
      { weightKg: 27.5, reps: 3 },
    ]);
    expect(calculateWarmupSets(35, 'kg', { barWeightKg: 20 })).toEqual([
      { weightKg: 20, reps: 5 },
      { weightKg: 27.5, reps: 3 },
    ]);
  });

  it("raises a light working weight's first steps to the bar (lbs)", () => {
    // 65 lb at a 5 lb step: 25, 40, 50 without a bar; 45, 50 with a 45 lb bar.
    const working = 65 * KG_PER_LB;
    expect(
      calculateWarmupSets(working, 'lbs').map((s) => inLbs(s.weightKg))
    ).toEqual([25, 40, 50]);
    const sets = calculateWarmupSets(working, 'lbs', {
      barWeightKg: 45 * KG_PER_LB,
    });
    expect(sets.map((s) => inLbs(s.weightKg))).toEqual([45, 50]);
    expect(sets.map((s) => s.reps)).toEqual([5, 3]);
  });

  it('leaves a normal working weight unchanged', () => {
    expect(calculateWarmupSets(100, 'kg', { barWeightKg: 20 })).toEqual(
      calculateWarmupSets(100, 'kg')
    );
    const working = 225 * KG_PER_LB;
    const sets = calculateWarmupSets(working, 'lbs', {
      barWeightKg: 45 * KG_PER_LB,
    });
    expect(sets).toEqual(calculateWarmupSets(working, 'lbs'));
    expect(sets.map((s) => inLbs(s.weightKg))).toEqual([90, 135, 180]);
  });

  it('gives just the bar, or nothing, when the working weight is near it', () => {
    expect(calculateWarmupSets(22.5, 'kg', { barWeightKg: 20 })).toEqual([
      { weightKg: 20, reps: 5 },
    ]);
    expect(calculateWarmupSets(20, 'kg', { barWeightKg: 20 })).toEqual([]);
    expect(calculateWarmupSets(15, 'kg', { barWeightKg: 20 })).toEqual([]);
  });

  it('gives nothing when the working weight equals the bar in pounds', () => {
    // 15 kg is 33.0693 lb once rounded, a hair under the 33.06934 lb working
    // weight; compared in kg there is nothing to warm up with.
    expect(calculateWarmupSets(15, 'lbs', { barWeightKg: 15 })).toEqual([]);
  });

  it('uses the bar as it is when its unit differs from the display unit', () => {
    // A 20 kg bar for someone who reads pounds is 44.1 lb, not 45.
    const sets = calculateWarmupSets(65 * KG_PER_LB, 'lbs', {
      barWeightKg: 20,
    });
    expect(sets[0]).toEqual({ weightKg: 20, reps: 5 });
  });

  it('keeps every step at or above the bar, climbing, and under the working weight', () => {
    for (const w of [22.5, 25, 30, 35, 42.5, 50, 62.5, 80, 140]) {
      const weights = calculateWarmupSets(w, 'kg', { barWeightKg: 20 }).map(
        (s) => s.weightKg
      );
      expect(weights.every((x) => x >= 20 && x < w)).toBe(true);
      for (let i = 1; i < weights.length; i++) {
        expect(weights[i]!).toBeGreaterThan(weights[i - 1]!);
      }
    }
  });

  it('ignores an unusable bar weight', () => {
    expect(calculateWarmupSets(35, 'kg', { barWeightKg: 0 })).toEqual(
      calculateWarmupSets(35, 'kg')
    );
    expect(calculateWarmupSets(35, 'kg', { barWeightKg: Number.NaN })).toEqual(
      calculateWarmupSets(35, 'kg')
    );
  });
});

describe('scaleSavedWarmupKg', () => {
  it('moves a saved warm-up with the working weight, by its share', () => {
    // 40 kg before 60 is 2/3; 2/3 of 102.5 is 68.3, rounded to 67.5.
    expect(scaleSavedWarmupKg(40, 60, 102.5, 'kg')).toBe(67.5);
    // ...and down again when the working weight drops.
    expect(scaleSavedWarmupKg(40, 60, 45, 'kg')).toBe(30);
  });

  it("rounds to the lifter's step and works in pounds", () => {
    expect(scaleSavedWarmupKg(40, 60, 102.5, 'kg', { increment: 1.25 })).toBe(
      68.75
    );
    // 65 lb before 135 lb, now 185 lb: 89.1, rounded to 90 lb.
    const kg = scaleSavedWarmupKg(
      65 * KG_PER_LB,
      135 * KG_PER_LB,
      185 * KG_PER_LB,
      'lbs'
    );
    expect(inLbs(kg!)).toBe(90);
  });

  it('keeps a barbell warm-up saved at or under the empty bar at the bar', () => {
    expect(scaleSavedWarmupKg(20, 60, 140, 'kg', { barWeightKg: 20 })).toBe(20);
    expect(scaleSavedWarmupKg(15, 60, 60, 'kg', { barWeightKg: 20 })).toBe(20);
    // A share that would land under the bar is raised to it.
    expect(scaleSavedWarmupKg(25, 100, 60, 'kg', { barWeightKg: 20 })).toBe(20);
  });

  it('keeps the saved weight when there is nothing to scale by', () => {
    expect(scaleSavedWarmupKg(42, 60, 60, 'kg')).toBe(42);
    expect(scaleSavedWarmupKg(40, null, 100, 'kg')).toBe(40);
    expect(scaleSavedWarmupKg(40, 0, 100, 'kg')).toBe(40);
    expect(scaleSavedWarmupKg(40, 60, null, 'kg')).toBe(40);
    expect(scaleSavedWarmupKg(null, 60, 100, 'kg')).toBeNull();
    // The same working weight as the preset: exactly as the lifter saved it,
    // even a warm-up saved at the working weight.
    expect(scaleSavedWarmupKg(60, 60, 60, 'kg')).toBe(60);
  });

  it('caps a warm-up saved at or above the working set below the working weight', () => {
    // After a deload (100 -> 90 kg), a warm-up saved at the old working
    // weight is the largest loadable step under 90, never 100.
    expect(scaleSavedWarmupKg(100, 100, 90, 'kg')).toBe(87.5);
    // One saved heavier than the working set (70 before 60) is capped too,
    // when the working weight moves up (100: 97.5) or down (50: 47.5).
    expect(scaleSavedWarmupKg(70, 60, 100, 'kg')).toBe(97.5);
    expect(scaleSavedWarmupKg(70, 60, 50, 'kg')).toBe(47.5);
    // ...on the lifter's step, in pounds (225 -> 185 lb: 180 lb).
    expect(
      scaleSavedWarmupKg(
        225 * KG_PER_LB,
        225 * KG_PER_LB,
        185 * KG_PER_LB,
        'lbs'
      )
    ).toBeCloseTo(180 * KG_PER_LB, 4);
    // Never under the bar: 60 before 60, deloaded to 21 kg on a 20 kg bar,
    // has no 2.5 kg step between the bar and 21, so it is the bar.
    expect(scaleSavedWarmupKg(60, 60, 21, 'kg', { barWeightKg: 20 })).toBe(20);
    // ...and a step above the bar when one fits (25 kg: 22.5).
    expect(scaleSavedWarmupKg(60, 60, 25, 'kg', { barWeightKg: 20 })).toBe(
      22.5
    );
  });

  it('never returns a bar heavier than a working weight under the bar', () => {
    // 15 kg typed on a barbell: the saved bar warm-up scales (1/3 of 15).
    expect(scaleSavedWarmupKg(20, 60, 15, 'kg', { barWeightKg: 20 })).toBe(5);
    // ...and rounds to the step with no bar floor (1/3 of 16 is 5.33 -> 5).
    expect(
      scaleSavedWarmupKg(20, 60, 16, 'kg', { increment: 2.5, barWeightKg: 20 })
    ).toBe(5);
    // Still the bar when the working weight is unknown.
    expect(scaleSavedWarmupKg(15, 60, null, 'kg', { barWeightKg: 20 })).toBe(
      20
    );
  });

  it('falls back to the bar, never the heavier saved weight, when no step fits', () => {
    // 59.5 before 60 against 22 kg rounds to 22.5, steps down to 20, which is
    // under a 45 lb bar (20.41 kg): the bar, not the 59.5 kg saved weight.
    const bar = 45 * KG_PER_LB;
    expect(
      scaleSavedWarmupKg(59.5, 60, 22, 'kg', { barWeightKg: bar })
    ).toBeCloseTo(bar, 6);
  });

  it('drops a step that rounds to nothing when there is no bar', () => {
    // As calculateWarmupSets drops it: no weight, not an unloadable share.
    // 0.5 before 60 is 0.0083; of 80 that is 0.67 kg, 0 on a 2.5 kg step.
    expect(scaleSavedWarmupKg(0.5, 60, 80, 'kg')).toBeNull();
    // No 2.5 kg step under a 2 kg working weight (was 1.98 and 1.99 kg).
    expect(scaleSavedWarmupKg(59.5, 60, 2, 'kg')).toBeNull();
    expect(scaleSavedWarmupKg(59.9, 60, 2, 'kg')).toBeNull();
    // The bar, when there is one lighter than the working set.
    expect(scaleSavedWarmupKg(0.5, 60, 80, 'kg', { barWeightKg: 20 })).toBe(20);
  });

  it('stays under the working weight', () => {
    // 57.5 before 60 is 0.958; of 22.5 that rounds up to 22.5, so it steps
    // down to 20.
    expect(scaleSavedWarmupKg(57.5, 60, 22.5, 'kg')).toBe(20);
  });
});

describe('warmupBarWeightKg', () => {
  it('is the inventory bar that suits a barbell exercise, in kg', () => {
    expect(warmupBarWeightKg(['Barbell'], presetInventory('kg'))).toBe(20);
    expect(warmupBarWeightKg(['EZ Bar'], presetInventory('kg'))).toBe(7.5);
    expect(warmupBarWeightKg(['Trap Bar'], presetInventory('kg'))).toBe(25);
    expect(warmupBarWeightKg(['barbell'], presetInventory('lbs'))).toBeCloseTo(
      45 * KG_PER_LB,
      6
    );
  });

  it('follows bars the person saved', () => {
    expect(
      warmupBarWeightKg(['barbell'], {
        unit: 'kg',
        bars: [{ id: 'b', name: 'Gym bar', kind: 'barbell', weight: 15 }],
      })
    ).toBe(15);
  });

  it('uses the bar linked to the exercise, even with no barbell tag', () => {
    const inventory = {
      unit: 'kg' as const,
      bars: [
        { id: 'b', name: null, kind: 'barbell' as const, weight: 20 },
        {
          id: 's',
          name: 'Safety squat bar',
          kind: 'other' as const,
          weight: 30,
        },
      ],
    };
    const link = { bar_id: 's', gym_machine_id: null };
    expect(warmupBarWeightKg(['Safety squat bar'], inventory, link)).toBe(30);
    expect(warmupBarWeightKg(['barbell'], inventory, link)).toBe(30);
    // The name alone no longer picks the bar.
    expect(warmupBarWeightKg(['Safety squat bar'], inventory)).toBeUndefined();
  });

  it('is undefined for anything not loaded on a bar', () => {
    const kg = presetInventory('kg');
    expect(warmupBarWeightKg(['Dumbbell'], kg)).toBeUndefined();
    expect(warmupBarWeightKg(['barbell', 'dumbbell'], kg)).toBeUndefined();
    expect(warmupBarWeightKg(['Machine'], kg)).toBeUndefined();
    expect(warmupBarWeightKg(null, kg)).toBeUndefined();
    expect(warmupBarWeightKg(['barbell'], null)).toBeUndefined();
  });
});

describe('normalizeWarmupMethod', () => {
  it('keeps a valid method, sorted by percent', () => {
    expect(
      normalizeWarmupMethod([
        { percent: 80, reps: 3 },
        { percent: 50, reps: 5 },
      ])
    ).toEqual([
      { percent: 50, reps: 5 },
      { percent: 80, reps: 3 },
    ]);
  });

  it('clamps and rounds, and skips unusable steps', () => {
    expect(
      normalizeWarmupMethod([
        { percent: 150, reps: 100 },
        { percent: 0, reps: 5 },
        { percent: 40.4, reps: 0 },
        null,
        { percent: 'x', reps: 5 },
        { percent: 60.4, reps: 4.6 },
      ])
    ).toEqual([
      { percent: 60, reps: 5 },
      { percent: 95, reps: 30 },
    ]);
  });

  it('falls back to the default when nothing is usable', () => {
    expect(normalizeWarmupMethod(undefined)).toEqual(DEFAULT_WARMUP_METHOD);
    expect(normalizeWarmupMethod([])).toEqual(DEFAULT_WARMUP_METHOD);
    expect(normalizeWarmupMethod([{ percent: 0, reps: 0 }])).toEqual(
      DEFAULT_WARMUP_METHOD
    );
  });

  it('keeps at most the step limit', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      percent: 10 + i * 5,
      reps: 5,
    }));
    expect(normalizeWarmupMethod(many)).toHaveLength(8);
  });
});

describe('usesDumbbells', () => {
  it('reads the equipment list', () => {
    expect(usesDumbbells(['Dumbbell'])).toBe(true);
    expect(usesDumbbells(['barbell', 'dumbbells'])).toBe(true);
    expect(usesDumbbells(['Barbell'])).toBe(false);
    expect(usesDumbbells('dumbbell')).toBe(true);
    expect(usesDumbbells(null)).toBe(false);
    expect(usesDumbbells([])).toBe(false);
  });
});

describe('findWarmupBaseIndex', () => {
  it('is the first working set, skipping warm-up and drop sets', () => {
    expect(
      findWarmupBaseIndex([
        { set_type: 'warmup', weight: 20 },
        { set_type: 'drop', weight: 60 },
        { set_type: 'normal', weight: 100 },
        { set_type: 'normal', weight: 105 },
      ])
    ).toBe(2);
  });

  it('uses a supplied placeholder weight for an untouched set', () => {
    expect(
      findWarmupBaseIndex([{ set_type: 'normal', weight: null }], () => 80)
    ).toBe(0);
  });

  it('is -1 when the first working set has no weight', () => {
    expect(findWarmupBaseIndex([{ set_type: 'normal', weight: null }])).toBe(
      -1
    );
    expect(findWarmupBaseIndex([{ set_type: 'warmup', weight: 20 }])).toBe(-1);
    expect(findWarmupBaseIndex([])).toBe(-1);
  });
});
