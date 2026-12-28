import { describe, it, expect } from 'vitest';
import {
  NO_ADAPTIVE_ADJUSTMENT,
  adaptiveAdjustmentForProgression,
  applyDeloadFactor,
  applyDeloadFactorKg,
  distributeProgressionReps,
  evaluateProgression,
  ExerciseProgressionConfig,
  LastExercisePerformance,
  ProgressionEvaluationResult,
} from '@workspace/shared';

describe('Progression Engine - Unit Tests', () => {
  const standardWeightConfig: ExerciseProgressionConfig = {
    targetSets: 3,
    repGoal: 24, // 3 sets x 8 reps = 24 total
    incrementType: 'weight',
    incrementValue: 5,
    equipmentBrand: 'Hammer Strength',
  };

  const standardRepConfig: ExerciseProgressionConfig = {
    targetSets: 3,
    repGoal: 24,
    incrementType: 'reps',
    incrementValue: 3,
  };

  it('should handle first session with no prior history', () => {
    const result = evaluateProgression(standardWeightConfig, null);
    expect(result.status).toBe('FIRST_SESSION');
    expect(result.suggestedWeight).toBe(0);
    expect(result.suggestedRepGoal).toBe(24);
  });

  it('should trigger WEIGHT increase when rep goal is hit or exceeded', () => {
    const lastSession: LastExercisePerformance = {
      baseWeight: 200,
      sets: [
        { setNumber: 1, reps: 9, weight: 200 },
        { setNumber: 2, reps: 8, weight: 200 },
        { setNumber: 3, reps: 8, weight: 200 },
      ], // Total = 25 reps (exceeds goal of 24)
    };

    const result = evaluateProgression(standardWeightConfig, lastSession);

    expect(result.goalAchieved).toBe(true);
    expect(result.status).toBe('PROGRESSION_WEIGHT_INCREASE');
    expect(result.suggestedWeight).toBe(205); // 200 + 5
    expect(result.totalRepsAchieved).toBe(25);
    expect(result.repDifference).toBe(1);
  });

  it('should trigger REPS increase when increment type is set to reps', () => {
    const lastSession: LastExercisePerformance = {
      baseWeight: 50,
      sets: [
        { setNumber: 1, reps: 8, weight: 50 },
        { setNumber: 2, reps: 8, weight: 50 },
        { setNumber: 3, reps: 8, weight: 50 },
      ], // Total = 24 reps (meets goal of 24)
    };

    const result = evaluateProgression(standardRepConfig, lastSession);

    expect(result.goalAchieved).toBe(true);
    expect(result.status).toBe('PROGRESSION_REPS_INCREASE');
    expect(result.suggestedWeight).toBe(50); // Weight remains the same
    expect(result.suggestedRepGoal).toBe(27); // 24 + 3 reps
  });

  it('should MAINTAIN weight and rep target when rep goal is missed', () => {
    const lastSession: LastExercisePerformance = {
      baseWeight: 200,
      sets: [
        { setNumber: 1, reps: 8, weight: 200 },
        { setNumber: 2, reps: 7, weight: 200 },
        { setNumber: 3, reps: 6, weight: 200 },
      ], // Total = 21 reps (goal is 24)
    };

    const result = evaluateProgression(standardWeightConfig, lastSession);

    expect(result.goalAchieved).toBe(false);
    expect(result.status).toBe('MAINTAIN_TARGET');
    expect(result.suggestedWeight).toBe(200); // No increase
    expect(result.suggestedRepGoal).toBe(24);
    expect(result.repDifference).toBe(-3);
  });

  it('should handle custom decimal increments (e.g. 2.5 kg plates or 7.5 lbs)', () => {
    const decimalConfig: ExerciseProgressionConfig = {
      targetSets: 3,
      repGoal: 45,
      incrementType: 'weight',
      incrementValue: 7.5,
    };

    const lastSession: LastExercisePerformance = {
      baseWeight: 145,
      sets: [
        { setNumber: 1, reps: 15, weight: 145 },
        { setNumber: 2, reps: 15, weight: 145 },
        { setNumber: 3, reps: 15, weight: 145 },
      ], // Total = 45 reps
    };

    const result = evaluateProgression(decimalConfig, lastSession);

    expect(result.goalAchieved).toBe(true);
    expect(result.suggestedWeight).toBe(152.5); // 145 + 7.5
  });
});

describe('distributeProgressionReps', () => {
  const repsIncrease = (suggestedRepGoal: number) => ({
    goalAchieved: true,
    status: 'PROGRESSION_REPS_INCREASE' as const,
    suggestedWeight: 100,
    suggestedRepGoal,
    totalRepsAchieved: 0,
    repDifference: 0,
    message: '',
  });

  it('gives every working set the per-set target in fixed mode', () => {
    expect(distributeProgressionReps(repsIncrease(9), 'fixed', 3)).toEqual([
      9, 9, 9,
    ]);
  });

  it('splits a session total, earlier sets taking the remainder', () => {
    expect(distributeProgressionReps(repsIncrease(26), 'rep_goal', 3)).toEqual([
      9, 9, 8,
    ]);
    expect(distributeProgressionReps(repsIncrease(24), 'step_load', 3)).toEqual(
      [8, 8, 8]
    );
  });

  it('is null unless reps went up', () => {
    expect(distributeProgressionReps(null, 'fixed', 3)).toBeNull();
    expect(
      distributeProgressionReps(
        { ...repsIncrease(9), status: 'PROGRESSION_WEIGHT_INCREASE' },
        'fixed',
        3
      )
    ).toBeNull();
    expect(
      distributeProgressionReps(
        { ...repsIncrease(9), goalAchieved: false },
        'fixed',
        3
      )
    ).toBeNull();
    expect(distributeProgressionReps(repsIncrease(9), 'fixed', 0)).toBeNull();
  });
});

describe('failure handling and AMRAP bonus (#3834)', () => {
  // GreySkull LP: 3 sets of 5, the last one AMRAP, +2.5 kg a session.
  const greyskull: ExerciseProgressionConfig = {
    progressionMode: 'fixed',
    targetSets: 3,
    repGoal: 5,
    incrementType: 'weight',
    incrementValue: 2.5,
    weightUnit: 'kg',
  };

  const session = (
    weight: number,
    reps: [number, number, number],
    lastType: string | null = 'AMRAP'
  ) => ({
    baseWeight: weight,
    sets: reps.map((r, i) => ({
      setNumber: i + 1,
      reps: r,
      weight,
      setType: i === 2 ? lastType : 'Working Set',
    })),
  });

  const last = (
    current: ReturnType<typeof session>,
    ...earlier: ReturnType<typeof session>[]
  ): LastExercisePerformance => ({ ...current, earlierSessions: earlier });

  it('leaves behaviour unchanged when no option is set', () => {
    const missed = evaluateProgression(
      greyskull,
      last(session(100, [5, 5, 3]), session(100, [5, 5, 4]))
    );
    expect(missed.status).toBe('MAINTAIN_TARGET');
    expect(missed.suggestedWeight).toBe(100);

    const bigAmrap = evaluateProgression(
      greyskull,
      last(session(100, [5, 5, 12]))
    );
    expect(bigAmrap.status).toBe('PROGRESSION_WEIGHT_INCREASE');
    expect(bigAmrap.suggestedWeight).toBe(102.5);
    expect(bigAmrap.incrementMultiplier).toBe(1);
  });

  it('still increases normally on success with failures allowed', () => {
    const result = evaluateProgression(
      { ...greyskull, failuresAllowed: 1 },
      last(session(100, [5, 5, 7]), session(100, [5, 5, 3]))
    );
    expect(result.status).toBe('PROGRESSION_WEIGHT_INCREASE');
    expect(result.suggestedWeight).toBe(102.5);
  });

  it('holds the weight while misses are within the failures allowed', () => {
    const result = evaluateProgression(
      { ...greyskull, failuresAllowed: 1 },
      // The miss before last was at a lighter weight, so it does not count.
      last(session(100, [5, 5, 3]), session(97.5, [5, 5, 4]))
    );
    expect(result.status).toBe('FAILURE_HOLD');
    expect(result.goalAchieved).toBe(false);
    expect(result.suggestedWeight).toBe(100);
    expect(result.consecutiveFailures).toBe(1);
  });

  it('deloads once the misses in a row exceed the failures allowed', () => {
    const result = evaluateProgression(
      { ...greyskull, failuresAllowed: 1 },
      last(session(100, [5, 5, 3]), session(100, [5, 5, 4]))
    );
    expect(result.status).toBe('DELOAD');
    expect(result.consecutiveFailures).toBe(2);
    expect(result.loadFactor).toBeCloseTo(0.9);
    expect(result.suggestedWeight).toBe(90);
  });

  it('deloads at once with no failures allowed', () => {
    const result = evaluateProgression(
      { ...greyskull, failuresAllowed: 0, deloadPercent: 15 },
      last(session(100, [5, 5, 4]))
    );
    expect(result.status).toBe('DELOAD');
    expect(result.suggestedWeight).toBe(85);
  });

  it('rounds the deload down to a loadable step in the lifter unit', () => {
    // 62.5 kg x 0.9 = 56.25, which is not loadable in 2.5 kg steps.
    const kg = evaluateProgression(
      { ...greyskull, failuresAllowed: 0 },
      last(session(62.5, [5, 5, 4]))
    );
    expect(kg.suggestedWeight).toBe(55);

    // 135 lb x 0.9 = 121.5; plates step 5 lb.
    const lbs = evaluateProgression(
      {
        ...greyskull,
        incrementValue: 5,
        weightUnit: 'lbs',
        failuresAllowed: 0,
      },
      last(session(135, [5, 5, 4]))
    );
    expect(lbs.suggestedWeight).toBe(120);
  });

  it('counts the misses only since the last success', () => {
    const result = evaluateProgression(
      { ...greyskull, failuresAllowed: 2 },
      last(
        session(100, [5, 5, 4]),
        session(100, [5, 4, 4]),
        session(100, [5, 5, 5]),
        session(100, [5, 5, 3])
      )
    );
    expect(result.status).toBe('FAILURE_HOLD');
    expect(result.consecutiveFailures).toBe(2);
  });

  it('follows StrongLifts: three misses allowed, deload on the fourth', () => {
    const config = { ...greyskull, failuresAllowed: 3 };
    const miss = () => session(100, [5, 5, 4], 'Working Set');
    expect(
      evaluateProgression(config, last(miss(), miss(), miss())).status
    ).toBe('FAILURE_HOLD');
    expect(
      evaluateProgression(config, last(miss(), miss(), miss(), miss())).status
    ).toBe('DELOAD');
  });

  it('holds instead of deloading a weight too light to drop a step', () => {
    const result = evaluateProgression(
      { ...greyskull, failuresAllowed: 0 },
      last(session(2.5, [5, 5, 4]))
    );
    expect(result.status).toBe('FAILURE_HOLD');
    expect(result.suggestedWeight).toBe(2.5);
  });

  it('applies failure handling to rep goal mode with a weight increment', () => {
    const result = evaluateProgression(
      {
        targetSets: 3,
        repGoal: 24,
        incrementType: 'weight',
        incrementValue: 5,
        failuresAllowed: 0,
      },
      { baseWeight: 200, sets: session(200, [8, 8, 6]).sets }
    );
    expect(result.status).toBe('DELOAD');
    expect(result.suggestedWeight).toBe(180);
  });

  it('ignores failure handling for rep progression', () => {
    const result = evaluateProgression(
      {
        ...greyskull,
        incrementType: 'reps',
        incrementValue: 1,
        failuresAllowed: 0,
      },
      last(session(100, [5, 5, 4]))
    );
    expect(result.status).toBe('MAINTAIN_TARGET');
  });

  it('adds the bonus increment when the AMRAP set reaches the threshold', () => {
    const config = { ...greyskull, amrapBonusReps: 10 };
    const result = evaluateProgression(config, last(session(100, [5, 5, 10])));
    expect(result.status).toBe('PROGRESSION_BONUS_INCREASE');
    expect(result.goalAchieved).toBe(true);
    expect(result.incrementMultiplier).toBe(2);
    expect(result.suggestedWeight).toBe(105);

    const tripled = evaluateProgression(
      { ...config, amrapBonusMultiplier: 3 },
      last(session(100, [5, 5, 11]))
    );
    expect(tripled.suggestedWeight).toBe(107.5);
  });

  it('gives no bonus below the threshold or without an AMRAP last set', () => {
    const config = { ...greyskull, amrapBonusReps: 10 };
    expect(
      evaluateProgression(config, last(session(100, [5, 5, 9]))).status
    ).toBe('PROGRESSION_WEIGHT_INCREASE');
    expect(
      evaluateProgression(config, last(session(100, [5, 5, 12], 'Working Set')))
        .status
    ).toBe('PROGRESSION_WEIGHT_INCREASE');
    // The mobile app logs an AMRAP set as a "failure" set.
    expect(
      evaluateProgression(config, last(session(100, [5, 5, 12], 'failure')))
        .status
    ).toBe('PROGRESSION_BONUS_INCREASE');
  });

  it('gives no bonus when the session missed the goal', () => {
    const result = evaluateProgression(
      { ...greyskull, amrapBonusReps: 10 },
      last(session(100, [4, 5, 12]))
    );
    expect(result.goalAchieved).toBe(false);
    expect(result.status).toBe('MAINTAIN_TARGET');
  });

  it('does not count an earlier drop set as a working set', () => {
    const earlier = session(100, [5, 5, 4], 'Working Set');
    earlier.sets.push({
      setNumber: 4,
      reps: 8,
      weight: 80,
      setType: 'Drop Set',
    });
    const result = evaluateProgression(
      { ...greyskull, failuresAllowed: 1 },
      last(session(100, [5, 5, 4], 'Working Set'), earlier)
    );
    // [5, 5, 4] plus an 8-rep drop set is still a miss, so this deloads.
    expect(result.status).toBe('DELOAD');
    expect(result.consecutiveFailures).toBe(2);
  });

  it('deloads onto a loadable step even for a small percentage', () => {
    // 51 kg x 0.99 = 50.49, rounded down to 50 (not 51 - 2.5 = 48.5).
    const result = evaluateProgression(
      { ...greyskull, failuresAllowed: 0, deloadPercent: 1 },
      last(session(51, [5, 5, 4]))
    );
    expect(result.status).toBe('DELOAD');
    expect(result.suggestedWeight).toBe(50);
  });

  it('judges the goal on working sets, not a trailing drop set', () => {
    // 3 x 5 met, then a 3-rep drop set: the session met its goal.
    const current = session(100, [5, 5, 5], 'Working Set');
    current.sets.push({ setNumber: 4, reps: 3, weight: 80, setType: 'drop' });
    const result = evaluateProgression(
      { ...greyskull, failuresAllowed: 0 },
      last(current)
    );
    expect(result.goalAchieved).toBe(true);
    expect(result.status).toBe('PROGRESSION_WEIGHT_INCREASE');
    expect(result.suggestedWeight).toBe(102.5);
  });

  it('reads the AMRAP set past a trailing drop set', () => {
    const current = session(100, [5, 5, 10]);
    current.sets.push({
      setNumber: 4,
      reps: 8,
      weight: 80,
      setType: 'Drop Set',
    });
    const result = evaluateProgression(
      { ...greyskull, amrapBonusReps: 10 },
      last(current)
    );
    expect(result.status).toBe('PROGRESSION_BONUS_INCREASE');
  });
});

describe('applyDeloadFactor (#3834)', () => {
  it('rounds down to a loadable step in the unit', () => {
    expect(applyDeloadFactor(100, 0.9, 'kg')).toBe(90);
    expect(applyDeloadFactor(62.5, 0.9, 'kg')).toBe(55);
    expect(applyDeloadFactor(51, 0.99, 'kg')).toBe(50);
    expect(applyDeloadFactor(135, 0.9, 'lbs')).toBe(120);
  });

  it('rounds a load just under a step down, not up (#3834 review)', () => {
    // 100 kg x (1 - 12.501%) = 87.499 kg: below 87.5, so 85, not 87.5.
    expect(applyDeloadFactor(100, 1 - 0.12501, 'kg')).toBe(85);
    // Float noise on an exact step still lands on it.
    expect(applyDeloadFactor(100, 0.9, 'kg')).toBe(90);
    expect(applyDeloadFactor(50, 0.95, 'kg')).toBe(47.5);
  });

  it('leaves a weight it cannot take a step off unchanged', () => {
    expect(applyDeloadFactor(2.5, 0.9, 'kg')).toBe(2.5);
    expect(applyDeloadFactor(0, 0.9, 'kg')).toBe(0);
    expect(applyDeloadFactor(100, 1, 'kg')).toBe(100);
  });

  it('rounds a stored kg weight in pounds for a pounds lifter', () => {
    const LB = 0.45359237;
    expect(applyDeloadFactorKg(135 * LB, 0.9, 'lbs')).toBeCloseTo(120 * LB, 3);
    expect(applyDeloadFactorKg(62.5, 0.9, 'kg')).toBe(55);
    // 120 lb is stored as 54.43 kg (119.9976 lb): a 25% deload is 90 lb,
    // not one 5 lb step lighter.
    expect(applyDeloadFactorKg(54.43, 0.75, 'lbs')).toBeCloseTo(90 * LB, 3);
  });
});

describe('adaptiveAdjustmentForProgression (#3834)', () => {
  const tooEasy = {
    ...NO_ADAPTIVE_ADJUSTMENT,
    reason: 'too_easy_repeated' as const,
    addIncrement: true,
  };
  const pain = {
    ...NO_ADAPTIVE_ADJUSTMENT,
    reason: 'pain_reported' as const,
    blockIncrease: true,
    loadFactor: 0.9,
  };
  const result = (status: ProgressionEvaluationResult['status']) =>
    ({ status }) as ProgressionEvaluationResult;

  it('turns coaching off on a deload', () => {
    expect(adaptiveAdjustmentForProgression(pain, result('DELOAD'))).toBe(
      NO_ADAPTIVE_ADJUSTMENT
    );
  });

  it('cancels a coaching increase during a failure hold', () => {
    expect(
      adaptiveAdjustmentForProgression(tooEasy, result('FAILURE_HOLD'))
    ).toBe(NO_ADAPTIVE_ADJUSTMENT);
  });

  it('keeps other adjustments as they are', () => {
    expect(adaptiveAdjustmentForProgression(pain, result('FAILURE_HOLD'))).toBe(
      pain
    );
    expect(
      adaptiveAdjustmentForProgression(tooEasy, result('MAINTAIN_TARGET'))
    ).toBe(tooEasy);
    expect(adaptiveAdjustmentForProgression(tooEasy, null)).toBe(tooEasy);
  });
});
