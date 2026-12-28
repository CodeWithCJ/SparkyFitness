import { presetInventory } from '@workspace/shared';
import {
  buildWarmupDrafts,
  hasLoggedWarmup,
} from '../../src/utils/warmupDrafts';
import { resolveWarmupOptions } from '../../src/utils/warmupSettings';

const prefs = {
  warmupCalculatorEnabled: true,
  warmupMethod: [
    { percent: 40, reps: 5 },
    { percent: 60, reps: 5 },
    { percent: 80, reps: 3 },
  ],
  warmupPlateRounding: { kg: 2.5, lbs: 5 },
  warmupDumbbellRounding: { kg: 1, lbs: 2 },
};

const card = (
  weightKg: number | null,
  snapshot: Record<string, unknown> | null = { modality: 'weight_reps' }
) =>
  ({
    sets: [{ id: 's1', set_type: null, weight: weightKg, reps: 5 }],
    exercise_snapshot: snapshot,
  }) as never;

describe('buildWarmupDrafts', () => {
  it('builds the ramp from the first working set, as display-unit text', () => {
    expect(buildWarmupDrafts(card(100), 'kg', prefs)).toEqual([
      { weight: '40.0', reps: '5' },
      { weight: '60.0', reps: '5' },
      { weight: '80.0', reps: '3' },
    ]);
  });

  it('keeps a machine position its own precision (#3990)', () => {
    const exercise = {
      sets: [{ id: 's1', set_type: null, weight: 10, reps: 5 }],
      exercise_snapshot: { modality: 'weight_reps' },
      machine: {
        id: 'm1',
        name: 'Cable',
        label: null,
        brand: null,
        notes: null,
        weight_stack: {
          unit: 'kg',
          ranges: [{ from: 1.25, step: 1.25, to: 10 }],
          add_ons: [],
        },
      },
    } as never;
    // 40/60/80% of 10 kg lowered onto 1.25 kg steps: 3.75, 5, 7.5.
    expect(
      buildWarmupDrafts(exercise, 'kg', prefs).map((d) => d.weight)
    ).toEqual(['3.75', '5', '7.5']);
  });

  it('works in pounds', () => {
    // 225 lb (102.06 kg) at a 5 lb step: 90, 135, 180
    const drafts = buildWarmupDrafts(card(225 * 0.45359237), 'lbs', prefs);
    expect(drafts.map((d) => d.weight)).toEqual(['90.0', '135.0', '180.0']);
  });

  it("follows the lifter's method", () => {
    const drafts = buildWarmupDrafts(card(100), 'kg', {
      ...prefs,
      warmupMethod: [
        { percent: 50, reps: 8 },
        { percent: 75, reps: 2 },
      ],
    });
    expect(drafts).toEqual([
      { weight: '50.0', reps: '8' },
      { weight: '75.0', reps: '2' },
    ]);
  });

  it('rounds a dumbbell exercise to the dumbbell step', () => {
    // 30 kg at 1 kg steps: 12, 18, 24. At the 2.5 plate step it would be
    // 12.5, 17.5, 25.
    const withDumbbells = card(30, {
      modality: 'weight_reps',
      equipment: ['Dumbbell'],
    });
    expect(
      buildWarmupDrafts(withDumbbells, 'kg', prefs).map((d) => d.weight)
    ).toEqual(['12.0', '18.0', '24.0']);
    expect(
      buildWarmupDrafts(card(30), 'kg', prefs).map((d) => d.weight)
    ).toEqual(['12.5', '17.5', '25.0']);
  });

  it('gives nothing when the calculator is off, there is no weight, or it is not a weight lift', () => {
    expect(
      buildWarmupDrafts(card(100), 'kg', {
        ...prefs,
        warmupCalculatorEnabled: false,
      })
    ).toEqual([]);
    expect(buildWarmupDrafts(card(null), 'kg', prefs)).toEqual([]);
    expect(
      buildWarmupDrafts(card(100, { modality: 'duration' }), 'kg', prefs)
    ).toEqual([]);
  });
});

describe('buildWarmupDrafts with the plate inventory', () => {
  const barbell = (weightKg: number) =>
    card(weightKg, { modality: 'weight_reps', equipment: ['Barbell'] });

  it('never starts a barbell ramp under the empty bar (kg)', () => {
    // 35 kg: 15, 20, 27.5 without the bar; the bar alone, then 27.5, with it.
    expect(
      buildWarmupDrafts(barbell(35), 'kg', prefs).map((d) => d.weight)
    ).toEqual(['15.0', '20.0', '27.5']);
    expect(
      buildWarmupDrafts(barbell(35), 'kg', prefs, presetInventory('kg'))
    ).toEqual([
      { weight: '20.0', reps: '5' },
      { weight: '27.5', reps: '3' },
    ]);
  });

  it('never starts a barbell ramp under the empty bar (lbs)', () => {
    const drafts = buildWarmupDrafts(
      barbell(65 * 0.45359237),
      'lbs',
      prefs,
      presetInventory('lbs')
    );
    expect(drafts).toEqual([
      { weight: '45.0', reps: '5' },
      { weight: '50.0', reps: '3' },
    ]);
  });

  it('leaves a normal barbell ramp and non-barbell exercises as they were', () => {
    expect(
      buildWarmupDrafts(barbell(100), 'kg', prefs, presetInventory('kg'))
    ).toEqual(buildWarmupDrafts(barbell(100), 'kg', prefs));
    const machine = card(35, {
      modality: 'weight_reps',
      equipment: ['Machine'],
    });
    expect(
      buildWarmupDrafts(machine, 'kg', prefs, presetInventory('kg'))
    ).toEqual(buildWarmupDrafts(machine, 'kg', prefs));
  });
});

describe('hasLoggedWarmup', () => {
  it('is true only for a logged warm-up', () => {
    expect(
      hasLoggedWarmup([{ setType: 'warmup', completedAt: '2026-10-06' }])
    ).toBe(true);
    expect(hasLoggedWarmup([{ setType: 'warmup', completedAt: null }])).toBe(
      false
    );
    expect(
      hasLoggedWarmup([{ setType: 'normal', completedAt: '2026-10-06' }])
    ).toBe(false);
  });
});

describe('resolveWarmupOptions', () => {
  it('picks the dumbbell or plate step for the unit', () => {
    expect(resolveWarmupOptions(prefs, 'lbs', ['dumbbell']).increment).toBe(2);
    expect(resolveWarmupOptions(prefs, 'lbs', ['barbell']).increment).toBe(5);
    expect(resolveWarmupOptions(prefs, 'kg', null).increment).toBe(2.5);
  });

  it('adds the bar weight only for a barbell exercise', () => {
    const inventory = presetInventory('kg');
    expect(
      resolveWarmupOptions(prefs, 'kg', ['Barbell'], inventory).barWeightKg
    ).toBe(20);
    expect(
      resolveWarmupOptions(prefs, 'kg', ['Dumbbell'], inventory)
    ).not.toHaveProperty('barWeightKg');
    expect(resolveWarmupOptions(prefs, 'kg', ['Barbell'])).not.toHaveProperty(
      'barWeightKg'
    );
  });

  it('falls back to the defaults for a missing or unusable setting', () => {
    const options = resolveWarmupOptions(
      {
        ...prefs,
        warmupMethod: [],
        warmupPlateRounding: { kg: 0, lbs: 5 },
      },
      'kg',
      null
    );
    expect(options.increment).toBe(2.5);
    expect(options.method).toEqual([
      { percent: 40, reps: 5 },
      { percent: 60, reps: 5 },
      { percent: 80, reps: 3 },
    ]);
  });
});
