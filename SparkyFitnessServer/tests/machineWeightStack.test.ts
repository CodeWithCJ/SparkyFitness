import { describe, expect, it } from 'vitest';
import {
  applyAdaptiveLoadFactorKg,
  applyDeloadFactorKg,
  calculateRampedWeightKg,
  calculateWarmupSets,
  clampToMachineStackKg,
  evaluateProgression,
  hasMachineStack,
  isMachineStackRangeAligned,
  keptWeightOnMachineStackKg,
  machineStackFromDraft,
  machineStackOverlap,
  machineStackPositionCount,
  machineStackPreview,
  machineStackToDraft,
  machineStackWeights,
  machineStackWeightsKg,
  machineWeightStackSchema,
  nearestOnMachineStackKg,
  parseMachineWeightStack,
  progressOnMachineStackKg,
  rampOnMachineStackKg,
  reduceOnMachineStackKg,
  scaleSavedWarmupKg,
  snapToMachineStackKg,
  stepAlongMachineStackKg,
  type MachineWeightStack,
} from '@workspace/shared';

// A lat pulldown: 4 kg steps from 4 to 24, then 5 kg steps up to 109.
const latPulldown: MachineWeightStack = {
  unit: 'kg',
  ranges: [
    { from: 4, step: 4, to: 24 },
    { from: 29, step: 5, to: 109 },
  ],
  add_ons: [],
};
// The same stack with a 2.5 kg add-on plate.
const latWithAddOn: MachineWeightStack = { ...latPulldown, add_ons: [2.5] };
// A leg press with 10 kg steps from 10 to 200.
const legPress: MachineWeightStack = {
  unit: 'kg',
  ranges: [{ from: 10, step: 10, to: 200 }],
  add_ons: [],
};
// A pound stack: 10 lb steps from 10 to 200.
const poundStack: MachineWeightStack = {
  unit: 'lbs',
  ranges: [{ from: 10, step: 10, to: 200 }],
  add_ons: [],
};

describe('machineStackWeights', () => {
  it('lists every pin position, lightest first', () => {
    const weights = machineStackWeights(latPulldown);
    expect(weights.slice(0, 8)).toEqual([4, 8, 12, 16, 20, 24, 29, 34]);
    expect(weights[weights.length - 1]).toBe(109);
    expect(weights).toHaveLength(23);
  });

  it('adds every combination of add-ons, each used at most once', () => {
    expect(
      machineStackWeights({
        unit: 'kg',
        ranges: [{ from: 5, step: 5, to: 15 }],
        add_ons: [2.5],
      })
    ).toEqual([5, 7.5, 10, 12.5, 15, 17.5]);
    expect(
      machineStackWeights({
        unit: 'kg',
        ranges: [{ from: 10, step: 10, to: 10 }],
        add_ons: [1, 2],
      })
    ).toEqual([10, 11, 12, 13]);
  });

  it('never adds an end the steps miss as a weight', () => {
    const missed: MachineWeightStack = {
      unit: 'kg',
      ranges: [{ from: 10, step: 10, to: 25 }],
      add_ons: [],
    };
    expect(machineStackWeights(missed)).toEqual([10, 20]);
    expect(isMachineStackRangeAligned(missed.ranges[0]!)).toBe(false);
    expect(machineWeightStackSchema.safeParse(missed).success).toBe(false);
    // An odd top plate is a range of its own.
    const oddTop: MachineWeightStack = {
      unit: 'kg',
      ranges: [
        { from: 10, step: 10, to: 20 },
        { from: 25, step: 25, to: 25 },
      ],
      add_ons: [],
    };
    expect(machineWeightStackSchema.safeParse(oddTop).success).toBe(true);
    expect(machineStackWeights(oddTop)).toEqual([10, 20, 25]);
  });

  it('lists a weight two ranges share once, without float noise', () => {
    expect(
      machineStackWeights({
        unit: 'kg',
        ranges: [
          { from: 0.7, step: 0.7, to: 2.1 },
          { from: 2.1, step: 1, to: 3.1 },
        ],
        add_ons: [],
      })
    ).toEqual([0.7, 1.4, 2.1, 3.1]);
  });

  it('gives nothing for a range that ends below its start', () => {
    const broken: MachineWeightStack = {
      unit: 'kg',
      ranges: [{ from: 50, step: 5, to: 10 }],
      add_ons: [2.5],
    };
    expect(machineStackWeights(broken)).toEqual([]);
    expect(hasMachineStack(broken)).toBe(false);
    expect(hasMachineStack(null)).toBe(false);
    expect(hasMachineStack(legPress)).toBe(true);
  });
});

describe('snapToMachineStackKg', () => {
  it('raises or lowers a weight to the positions around it', () => {
    expect(snapToMachineStackKg(latPulldown, 26, 'up')).toBe(29);
    expect(snapToMachineStackKg(latPulldown, 26, 'down')).toBe(24);
  });

  it('keeps a weight that is already on the stack', () => {
    expect(snapToMachineStackKg(latPulldown, 44, 'up')).toBe(44);
    expect(snapToMachineStackKg(latPulldown, 44, 'down')).toBe(44);
  });

  it('is null above the top, under the bottom and without a stack', () => {
    expect(snapToMachineStackKg(latPulldown, 110, 'up')).toBeNull();
    expect(snapToMachineStackKg(latPulldown, 3, 'down')).toBeNull();
    expect(snapToMachineStackKg(null, 44, 'up')).toBeNull();
    expect(snapToMachineStackKg(undefined, 44, 'down')).toBeNull();
  });

  it('snaps a stored kg weight on a pound stack in pounds', () => {
    // 40 lb is stored as 18.14 kg, which reads back as 39.99 lb.
    expect(snapToMachineStackKg(poundStack, 18.14, 'down')).toBe(18.1437);
    expect(snapToMachineStackKg(poundStack, 18.14, 'up')).toBe(18.1437);
    // 45 lb (20.41 kg) lies between 40 and 50 lb.
    expect(snapToMachineStackKg(poundStack, 20.41, 'down')).toBe(18.1437);
    expect(snapToMachineStackKg(poundStack, 20.41, 'up')).toBe(22.6796);
  });
});

describe('stepAlongMachineStackKg', () => {
  it('moves one position up or down, add-ons included', () => {
    expect(stepAlongMachineStackKg(latWithAddOn, 44, 1)).toBe(46.5);
    expect(stepAlongMachineStackKg(latWithAddOn, 46.5, 1)).toBe(49);
    expect(stepAlongMachineStackKg(latWithAddOn, 44, -1)).toBe(41.5);
  });

  it('moves a weight between positions to the neighbour on that side', () => {
    expect(stepAlongMachineStackKg(latPulldown, 45, 1)).toBe(49);
    expect(stepAlongMachineStackKg(latPulldown, 45, -1)).toBe(44);
  });

  it('is null past either end and without a stack', () => {
    expect(stepAlongMachineStackKg(latPulldown, 109, 1)).toBeNull();
    expect(stepAlongMachineStackKg(latPulldown, 4, -1)).toBeNull();
    expect(stepAlongMachineStackKg(null, 44, 1)).toBeNull();
  });
});

describe('progressOnMachineStackKg', () => {
  it('raises last weight plus increment to the next position', () => {
    // 44 + 2.5 = 46.5 is not on the stack: the next position is 49.
    expect(progressOnMachineStackKg(latPulldown, 46.5, 44)).toBe(49);
    // With the add-on plate, 46.5 is a position.
    expect(progressOnMachineStackKg(latWithAddOn, 46.5, 44)).toBe(46.5);
    // A 2.5 kg increment on 10 kg leg press steps still moves up.
    expect(progressOnMachineStackKg(legPress, 82.5, 80)).toBe(90);
  });

  it('holds at the top of the stack', () => {
    expect(progressOnMachineStackKg(latPulldown, 111.5, 109)).toBe(109);
    // A last weight above the stack (extra plates) is not lowered.
    expect(progressOnMachineStackKg(latPulldown, 122.5, 120)).toBe(120);
  });

  it('is null without a stack', () => {
    expect(progressOnMachineStackKg(null, 46.5, 44)).toBeNull();
  });
});

describe('fixed weights stay inside the set', () => {
  it('clamps to the lightest and heaviest weight', () => {
    expect(clampToMachineStackKg(latPulldown, 120)).toBe(109);
    expect(clampToMachineStackKg(latPulldown, 2)).toBe(4);
    expect(clampToMachineStackKg(latPulldown, 46.5)).toBe(46.5);
    expect(clampToMachineStackKg(null, 120)).toBe(120);
  });

  it('does not restart double progression when it only gets lighter', () => {
    const result = evaluateProgression(
      {
        progressionMode: 'double_progression',
        targetSets: 1,
        repGoal: 12,
        repRangeMin: 8,
        incrementType: 'weight',
        incrementValue: 2.5,
        weightUnit: 'kg',
        machineStack: latPulldown,
        fixedWeights: true,
      },
      { baseWeight: 120, sets: [{ setNumber: 1, reps: 12, weight: 120 }] }
    );
    expect(result).toMatchObject({
      status: 'MAINTAIN_TARGET',
      suggestedWeight: 109,
      suggestedRepGoal: 12,
    });
  });
});

describe('reduceOnMachineStackKg', () => {
  it('lowers the reduced weight to a position', () => {
    // A 10% deload from 49: 44.1 lowers to 44.
    expect(reduceOnMachineStackKg(latPulldown, 49, 0.9)).toBe(44);
    expect(reduceOnMachineStackKg(latWithAddOn, 49, 0.9)).toBe(44);
    // 20% off 150 on the leg press: 120.
    expect(reduceOnMachineStackKg(legPress, 150, 0.8)).toBe(120);
  });

  it('goes at least one position lighter', () => {
    // 2% off 49 is 48.02, which would round back to 46.5 with the add-on
    // and to 44 without it: each is one position under 49.
    expect(reduceOnMachineStackKg(latWithAddOn, 49, 0.98)).toBe(46.5);
    expect(reduceOnMachineStackKg(latPulldown, 49, 0.98)).toBe(44);
  });

  it('takes the bottom position when the reduction goes under it', () => {
    expect(reduceOnMachineStackKg(latPulldown, 8, 0.4)).toBe(4);
  });

  it('keeps a weight that cannot get lighter', () => {
    expect(reduceOnMachineStackKg(latPulldown, 4, 0.9)).toBe(4);
    expect(reduceOnMachineStackKg(latPulldown, 49, 1)).toBe(49);
  });

  it('is null without a stack', () => {
    expect(reduceOnMachineStackKg(null, 49, 0.9)).toBeNull();
  });
});

describe('machineWeightStackSchema', () => {
  it('accepts a stack and reads a stored one back', () => {
    expect(machineWeightStackSchema.safeParse(latWithAddOn).success).toBe(true);
    expect(parseMachineWeightStack(latWithAddOn)).toEqual(latWithAddOn);
  });

  it('reads a damaged stored stack as no stack', () => {
    expect(parseMachineWeightStack(null)).toBeNull();
    expect(parseMachineWeightStack({ unit: 'kg' })).toBeNull();
    expect(parseMachineWeightStack({ ...latPulldown, ranges: [] })).toBeNull();
  });

  it('limits the number of positions', () => {
    const ranges = [{ from: 1, step: 0.5, to: 200 }];
    expect(machineStackPositionCount(ranges)).toBeGreaterThan(200);
    expect(
      machineWeightStackSchema.safeParse({ unit: 'kg', ranges, add_ons: [] })
        .success
    ).toBe(false);
  });
});

describe('suggestions on a machine', () => {
  const met = (weight: number) => ({
    baseWeight: weight,
    sets: [
      { setNumber: 1, reps: 8, weight },
      { setNumber: 2, reps: 8, weight },
    ],
  });
  const missed = (weight: number) => ({
    baseWeight: weight,
    sets: [
      { setNumber: 1, reps: 5, weight },
      { setNumber: 2, reps: 5, weight },
    ],
  });
  const config = {
    progressionMode: 'rep_goal' as const,
    targetSets: 2,
    repGoal: 16,
    incrementType: 'weight' as const,
    incrementValue: 2.5,
    weightUnit: 'kg' as const,
    machineStack: latPulldown,
  };

  it('suggests the next weight the machine has after a met goal', () => {
    const result = evaluateProgression(config, met(44));
    expect(result.status).toBe('PROGRESSION_WEIGHT_INCREASE');
    expect(result.suggestedWeight).toBe(49);
    expect(
      evaluateProgression({ ...config, machineStack: null }, met(44))
        .suggestedWeight
    ).toBe(46.5);
  });

  it('works in pounds on a kg stack', () => {
    // 97 lb is 44 kg; 97 + 5 lb is 46.27 kg, raised to 49 kg (108.03 lb).
    const result = evaluateProgression(
      { ...config, incrementValue: 5, weightUnit: 'lbs' },
      met(97)
    );
    expect(result.suggestedWeight).toBe(108.03);
  });

  it('deloads to a weight the machine has', () => {
    const result = evaluateProgression(
      { ...config, failuresAllowed: 0, deloadPercent: 10 },
      missed(49)
    );
    expect(result.status).toBe('DELOAD');
    expect(result.suggestedWeight).toBe(44);
  });

  it('lowers a stored kg weight on the stack for a deload or a lighter day', () => {
    expect(applyDeloadFactorKg(49, 0.9, 'kg', latPulldown)).toBe(44);
    expect(applyDeloadFactorKg(49, 0.9, 'kg')).toBe(42.5);
    expect(applyAdaptiveLoadFactorKg(49, 0.9, 'kg', latPulldown)).toBe(44);
    expect(applyAdaptiveLoadFactorKg(49, 0.9, 'kg', null)).toBe(42.5);
  });

  it('lowers each warm-up to a weight the machine has', () => {
    // 40/60/80% of 49: 19.6, 29.4 and 39.2 come down to 16, 29 and 39.
    expect(
      calculateWarmupSets(49, 'kg', { machineStack: latPulldown })
    ).toEqual([
      { weightKg: 16, reps: 5 },
      { weightKg: 29, reps: 5 },
      { weightKg: 39, reps: 3 },
    ]);
    // A step with no position under it is dropped.
    expect(
      calculateWarmupSets(12, 'kg', { machineStack: latPulldown })
    ).toEqual([
      { weightKg: 4, reps: 5 },
      { weightKg: 8, reps: 3 },
    ]);
  });

  it('scales a saved warm-up onto the stack, under the working weight', () => {
    // Saved 20 before 50: 40% of today's 49 is 19.6, down to 16.
    expect(
      scaleSavedWarmupKg(20, 50, 49, 'kg', { machineStack: latPulldown })
    ).toBe(16);
    // Saved at the working weight: the next position under today's 49.
    expect(
      scaleSavedWarmupKg(50, 50, 49, 'kg', { machineStack: latPulldown })
    ).toBe(44);
    // Nothing under the working weight: no warm-up weight.
    expect(
      scaleSavedWarmupKg(4, 8, 4, 'kg', { machineStack: latPulldown })
    ).toBeNull();
  });
});

describe('machine stack drafts', () => {
  const draft = (
    ranges: { from: string; step: string; to: string }[],
    addOns: string[] = []
  ) => ({ unit: 'kg' as const, ranges, addOns });

  it('reads typed text as a stack, decimal commas included', () => {
    expect(
      machineStackFromDraft(
        draft(
          [
            { from: '4', step: '4', to: '24' },
            { from: '29', step: '5', to: '109' },
          ],
          ['2,5']
        )
      )
    ).toEqual({ stack: latWithAddOn, issue: null });
  });

  it('is no stack when nothing is typed, and ignores empty rows', () => {
    expect(machineStackFromDraft(draft([]))).toEqual({
      stack: null,
      issue: null,
    });
    expect(
      machineStackFromDraft(
        draft([
          { from: '', step: '', to: '' },
          { from: '10', step: '10', to: '200' },
        ])
      ).stack
    ).toEqual(legPress);
  });

  it('needs no step for a range of one weight', () => {
    expect(
      machineStackFromDraft(draft([{ from: '50', step: '', to: '50' }])).stack
        ?.ranges
    ).toEqual([{ from: 50, step: 50, to: 50 }]);
  });

  it('names the ends that fit when a range misses its end', () => {
    expect(
      machineStackFromDraft(
        draft([
          { from: '', step: '', to: '' },
          { from: '4', step: '4', to: '99' },
        ])
      )
    ).toEqual({
      stack: null,
      issue: 'range_end',
      rangeEnd: { index: 1, below: 96, above: 100 },
    });
    expect(
      machineStackFromDraft(draft([{ from: '29', step: '12', to: '188' }]))
        .rangeEnd
    ).toEqual({ index: 0, below: 185, above: 197 });
  });

  it('names what is wrong', () => {
    expect(
      machineStackFromDraft(draft([{ from: '5', step: '', to: '100' }])).issue
    ).toBe('incomplete');
    expect(machineStackFromDraft(draft([], ['2.5'])).issue).toBe('incomplete');
    expect(
      machineStackFromDraft(draft([{ from: 'x', step: '5', to: '100' }])).issue
    ).toBe('invalid');
    expect(
      machineStackFromDraft(draft([{ from: '5', step: '0', to: '100' }])).issue
    ).toBe('invalid');
    expect(
      machineStackFromDraft(draft([{ from: '100', step: '5', to: '5' }])).issue
    ).toBe('range_order');
    expect(
      machineStackFromDraft(draft([{ from: '1', step: '0.5', to: '200' }]))
        .issue
    ).toBe('too_many_positions');
  });

  it('turns a saved stack back into the same text', () => {
    const text = machineStackToDraft(latWithAddOn, 'lbs');
    expect(text).toEqual(
      draft(
        [
          { from: '4', step: '4', to: '24' },
          { from: '29', step: '5', to: '109' },
        ],
        ['2.5']
      )
    );
    expect(machineStackFromDraft(text).stack).toEqual(latWithAddOn);
    expect(machineStackToDraft(null, 'lbs')).toEqual({
      unit: 'lbs',
      ranges: [],
      addOns: [],
    });
  });

  it('previews the first weights, the heaviest and the count', () => {
    expect(machineStackPreview(latPulldown)).toEqual({
      head: [4, 8, 12, 16, 20, 24],
      last: 109,
      count: 23,
    });
    expect(
      machineStackPreview({
        unit: 'kg',
        ranges: [{ from: 5, step: 5, to: 15 }],
        add_ons: [],
      })
    ).toEqual({ head: [5, 10, 15], last: null, count: 3 });
  });
});

describe('ramps on a machine', () => {
  it('puts each step on the stack, at least one position past the last', () => {
    // +2.5 kg per set from 44: 46.5 rises to 49, 49 would repeat, so 54.
    expect(
      [0, 1, 2].map((step) => rampOnMachineStackKg(latPulldown, 44, step, 2.5))
    ).toEqual([44, 49, 54]);
    // With the add-on plate 46.5 is a weight the machine has.
    expect(
      [1, 2].map((step) => rampOnMachineStackKg(latWithAddOn, 44, step, 2.5))
    ).toEqual([46.5, 49]);
  });

  it('ramps down onto the stack and holds at the end of it', () => {
    expect(
      [1, 2].map((step) => rampOnMachineStackKg(latPulldown, 49, step, -2.5))
    ).toEqual([44, 39]);
    expect(rampOnMachineStackKg(latPulldown, 109, 2, 5)).toBe(109);
    expect(rampOnMachineStackKg(latPulldown, 4, 1, -2)).toBe(4);
  });

  it('is what the ramp helper uses when a stack is given', () => {
    expect(calculateRampedWeightKg(44, 2, 2.5, 'kg', latPulldown)).toBe(54);
    expect(calculateRampedWeightKg(44, 2, 2.5, 'kg')).toBe(49);
    expect(rampOnMachineStackKg(null, 44, 2, 2.5)).toBeNull();
  });
});

describe('weights taken over as they are', () => {
  it('go to the nearest weight the machine has, the lighter on a tie', () => {
    expect(nearestOnMachineStackKg(latPulldown, 32)).toBe(34);
    expect(nearestOnMachineStackKg(latPulldown, 31)).toBe(29);
    expect(nearestOnMachineStackKg(latPulldown, 31.5)).toBe(29);
    expect(nearestOnMachineStackKg(latPulldown, 44)).toBe(44);
  });

  it('stay outside the stack and without one', () => {
    expect(nearestOnMachineStackKg(latPulldown, 120)).toBe(120);
    expect(nearestOnMachineStackKg(latPulldown, 2)).toBe(2);
    expect(nearestOnMachineStackKg(null, 32)).toBeNull();
  });

  it('make a hold suggest the nearest weight the machine has', () => {
    const result = evaluateProgression(
      {
        progressionMode: 'rep_goal',
        targetSets: 2,
        repGoal: 16,
        incrementType: 'weight',
        incrementValue: 2.5,
        weightUnit: 'kg',
        machineStack: latPulldown,
      },
      {
        baseWeight: 32,
        sets: [
          { setNumber: 1, reps: 5, weight: 32 },
          { setNumber: 2, reps: 5, weight: 32 },
        ],
      }
    );
    expect(result.status).toBe('MAINTAIN_TARGET');
    expect(result.suggestedWeight).toBe(34);
  });
});

describe('overlapping ranges', () => {
  const draft = (ranges: { from: string; step: string; to: string }[]) => ({
    unit: 'kg' as const,
    ranges,
    addOns: [],
  });

  it('are refused, touching ends included, and named', () => {
    expect(
      machineStackOverlap([
        { from: 20, step: 5, to: 100 },
        { from: 4, step: 4, to: 24 },
      ])
    ).toEqual([0, 1]);
    expect(
      machineStackOverlap([
        { from: 4, step: 4, to: 24 },
        { from: 24, step: 5, to: 99 },
      ])
    ).toEqual([0, 1]);
    expect(machineStackOverlap(latPulldown.ranges)).toBeNull();
    expect(
      machineWeightStackSchema.safeParse({
        unit: 'kg',
        ranges: [
          { from: 4, step: 4, to: 24 },
          { from: 20, step: 5, to: 100 },
        ],
        add_ons: [],
      }).success
    ).toBe(false);
    expect(
      machineStackFromDraft(
        draft([
          { from: '20', step: '5', to: '100' },
          { from: '', step: '', to: '' },
          { from: '4', step: '4', to: '24' },
        ])
      )
    ).toEqual({
      stack: null,
      issue: 'range_overlap',
      rangeOverlap: { first: 0, second: 2 },
    });
  });

  it('are saved lightest first, whatever order they were typed in', () => {
    expect(
      machineStackFromDraft(
        draft([
          { from: '20', step: '5', to: '100' },
          { from: '4', step: '4', to: '16' },
        ])
      ).stack?.ranges
    ).toEqual([
      { from: 4, step: 4, to: 16 },
      { from: 20, step: 5, to: 100 },
    ]);
  });
});

describe('review follow-ups (#4098)', () => {
  const tens: MachineWeightStack = {
    unit: 'kg',
    ranges: [{ from: 10, step: 10, to: 100 }],
    add_ons: [],
  };

  it('treats a stack of another shape as no stack instead of failing', () => {
    const damaged = { unit: 'kg' } as unknown as MachineWeightStack;
    expect(hasMachineStack(damaged)).toBe(false);
    expect(snapToMachineStackKg(damaged, 40, 'up')).toBeNull();
    expect(nearestOnMachineStackKg(damaged, 40)).toBeNull();
    expect(calculateWarmupSets(40, 'kg', { machineStack: damaged })).toEqual(
      calculateWarmupSets(40, 'kg')
    );
  });

  it('takes the lighter position at a decimal midpoint', () => {
    const fine: MachineWeightStack = {
      unit: 'kg',
      ranges: [{ from: 10.1, step: 0.1, to: 10.2 }],
      add_ons: [],
    };
    expect(nearestOnMachineStackKg(fine, 10.15)).toBe(10.1);
  });

  it('deloads to the lightest position when the target is under the stack', () => {
    const small: MachineWeightStack = {
      unit: 'kg',
      ranges: [{ from: 10, step: 1, to: 12 }],
      add_ons: [],
    };
    expect(reduceOnMachineStackKg(small, 12, 0.5)).toBe(10);
    expect(reduceOnMachineStackKg(small, 10, 0.5)).toBe(10);
  });

  it('allows at most two decimals, as set weights are stored', () => {
    expect(
      machineWeightStackSchema.safeParse({
        unit: 'kg',
        ranges: [{ from: 10, step: 0.125, to: 11 }],
        add_ons: [],
      }).success
    ).toBe(false);
  });

  it('puts a saved warm-up on the stack when the working weight is unchanged', () => {
    expect(scaleSavedWarmupKg(25, 50, 50, 'kg', { machineStack: tens })).toBe(
      20
    );
  });

  it('drops a saved warm-up with no position under its target', () => {
    // 10 before 100 is 10%: 2 kg of today's 20 kg, under the stack.
    expect(
      scaleSavedWarmupKg(10, 100, 20, 'kg', { machineStack: tens })
    ).toBeNull();
  });
});

describe('machineStackWeightsKg', () => {
  it('lists the weights in kg as the apps store them', () => {
    expect(machineStackWeightsKg(poundStack).slice(0, 2)).toEqual([
      4.5359, 9.0718,
    ]);
    expect(machineStackWeightsKg(legPress).slice(0, 2)).toEqual([10, 20]);
    expect(machineStackWeightsKg(null)).toEqual([]);
  });
});

describe('keptWeightOnMachineStackKg', () => {
  const tens: MachineWeightStack = {
    unit: 'kg',
    ranges: [{ from: 10, step: 10, to: 100 }],
    add_ons: [],
  };

  it('puts a working set on the nearest position', () => {
    expect(keptWeightOnMachineStackKg(tens, 97, false)).toBe(100);
    expect(keptWeightOnMachineStackKg(tens, 93, false)).toBe(90);
  });

  it('only lowers a warm-up or drop set, so it never reaches the working weight', () => {
    expect(keptWeightOnMachineStackKg(tens, 97, true)).toBe(90);
    expect(keptWeightOnMachineStackKg(tens, 100, true)).toBe(100);
    // Outside the stack it is left as it is.
    expect(keptWeightOnMachineStackKg(tens, 5, true)).toBe(5);
    expect(keptWeightOnMachineStackKg(tens, 120, true)).toBe(120);
  });

  it('is null without a stack', () => {
    expect(keptWeightOnMachineStackKg(null, 97, true)).toBeNull();
  });
});
