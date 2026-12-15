import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXERCISE_MACRO_SPLIT,
  EXERCISE_MACRO_SPLIT_PRESETS,
  exerciseMacroCreditApplies,
  exerciseMacroSplitPresetOf,
  isValidExerciseMacroSplit,
  resolveExerciseMacroTargets,
  type MacroGoalFields,
} from '@workspace/shared';

const grams: MacroGoalFields = { protein: 150, carbs: 250, fat: 70 };
const percentages: MacroGoalFields = {
  protein_percentage: 30,
  carbs_percentage: 40,
  fat_percentage: 30,
};

const resolve = (
  goal: MacroGoalFields,
  creditKcal: number,
  splitMode: 'goal' | 'custom',
  split: readonly number[] = DEFAULT_EXERCISE_MACRO_SPLIT,
  macroCalories = 2000
) =>
  resolveExerciseMacroTargets({
    goal,
    macroCalories,
    creditKcal,
    splitMode,
    split,
  });

describe('resolveExerciseMacroTargets', () => {
  it('adds all carbs on top of gram goals', () => {
    expect(resolve(grams, 200, 'custom')).toMatchObject({
      protein: 150,
      carbs: 300,
      fat: 70,
      added: { protein: 0, carbs: 50, fat: 0 },
    });
  });

  it("keeps today's rule for percentage goals in goal mode", () => {
    const result = resolve(percentages, 200, 'goal');
    expect(result.protein).toBe(165);
    expect(result.carbs).toBe(220);
    expect(result.fat).toBeCloseTo(73.33, 1);
    expect(result.added).toMatchObject({ protein: 15, carbs: 20 });
  });

  it('leaves gram goals alone in goal mode', () => {
    expect(resolve(grams, 200, 'goal')).toMatchObject({
      protein: 150,
      carbs: 250,
      fat: 70,
      added: { protein: 0, carbs: 0, fat: 0 },
    });
  });

  it('adds the split on top of percentage goals', () => {
    const allCarbs = resolve(percentages, 200, 'custom');
    expect(allCarbs.carbs).toBe(250);
    expect(allCarbs.protein).toBe(150);
    expect(allCarbs.fat).toBeCloseTo(66.67, 1);

    const half = resolve(
      percentages,
      200,
      'custom',
      EXERCISE_MACRO_SPLIT_PRESETS.carbsAndFat
    );
    expect(half.carbs).toBe(225);
    expect(half.added.fat).toBe(11.1);
    expect(half.fat).toBeCloseTo(77.77, 1);
  });

  it('works with a g/kg goal', () => {
    const goal: MacroGoalFields = {
      protein_g_per_kg: 2,
      carbs_percentage: 40,
      fat: 70,
      macro_reference_weight_kg: 80,
    };
    const result = resolve(goal, 300, 'custom', [20, 60, 20]);
    expect(result.protein).toBe(175);
    expect(result.carbs).toBe(245);
    expect(result.fat).toBeCloseTo(76.7, 1);
  });

  it.each([0, -150, Number.NaN])('never subtracts (%s kcal)', (credit) => {
    expect(resolve(grams, credit, 'custom')).toMatchObject({
      protein: 150,
      carbs: 250,
      fat: 70,
      added: { protein: 0, carbs: 0, fat: 0 },
    });
  });

  it('falls back to all carbs for an invalid split', () => {
    expect(resolve(grams, 200, 'custom', [50, 50, 50]).carbs).toBe(300);
  });
});

describe('exercise macro split rules', () => {
  it('validates three whole percentages adding up to 100', () => {
    expect(isValidExerciseMacroSplit([30, 40, 30])).toBe(true);
    for (const split of [
      [30, 30, 30],
      [50, 50],
      [-10, 60, 50],
      [33.5, 33.5, 33],
    ]) {
      expect(isValidExerciseMacroSplit(split)).toBe(false);
    }
  });

  it('round-trips the presets', () => {
    expect(exerciseMacroSplitPresetOf([0, 100, 0])).toBe('allCarbs');
    expect(exerciseMacroSplitPresetOf([0, 50, 50])).toBe('carbsAndFat');
    expect(exerciseMacroSplitPresetOf([10, 80, 10])).toBeNull();
  });

  it.each([
    [grams, true, 'goal', false],
    [grams, true, 'custom', true],
    [grams, false, 'custom', false],
    [percentages, true, 'goal', true],
    [percentages, false, 'goal', false],
  ] as const)(
    'applies for %j, adjust %s, mode %s: %s',
    (goal, adjust, mode, expected) => {
      expect(
        exerciseMacroCreditApplies(goal, {
          adjust_macros_with_exercise: adjust,
          exercise_macro_split_mode: mode,
        })
      ).toBe(expected);
    }
  );
});
