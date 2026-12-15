import { presetInventory } from '@workspace/shared';
import {
  exerciseDistanceUnit,
  exerciseWeightUnit,
  inventoryForExerciseUnit,
  toggleExerciseUnits,
} from '../../src/utils/exerciseUnits';

describe('exerciseUnits', () => {
  it('falls back to the preference when an exercise has no switch', () => {
    expect(exerciseWeightUnit({}, 'e1', 'kg')).toBe('kg');
    expect(exerciseWeightUnit(undefined, 'e1', 'lbs')).toBe('lbs');
    expect(
      exerciseDistanceUnit({ e1: { distance: 'miles' } }, 'e1', 'km')
    ).toBe('miles');
  });

  it('flips a kind and drops the key once it equals the preference again', () => {
    const once = toggleExerciseUnits({}, 'e1', ['weight'], 'kg', 'km');
    expect(once).toEqual({ e1: { weight: 'lbs' } });
    expect(toggleExerciseUnits(once, 'e1', ['weight'], 'kg', 'km')).toEqual({});
  });

  it('keeps the other exercises and does not mutate its input', () => {
    const before = { e2: { weight: 'lbs' as const } };
    const next = toggleExerciseUnits(before, 'e1', ['distance'], 'kg', 'km');
    expect(next).toEqual({
      e2: { weight: 'lbs' },
      e1: { distance: 'miles' },
    });
    expect(before).toEqual({ e2: { weight: 'lbs' } });
  });

  it('flips a carry pair together', () => {
    expect(
      toggleExerciseUnits({}, 'e1', ['weight', 'distance'], 'kg', 'km')
    ).toEqual({ e1: { weight: 'lbs', distance: 'miles' } });
  });

  describe('inventoryForExerciseUnit', () => {
    it('uses the standard set of the switched unit when the saved plates are in the other', () => {
      const kg = presetInventory('kg');
      expect(inventoryForExerciseUnit(kg, 'lbs', 'kg').unit).toBe('lbs');
    });

    it('keeps the saved plates when the exercise is not switched or already matches', () => {
      const kg = presetInventory('kg');
      expect(inventoryForExerciseUnit(kg, 'kg', 'kg')).toBe(kg);
      const lb = presetInventory('lbs');
      expect(inventoryForExerciseUnit(lb, 'lbs', 'kg')).toBe(lb);
    });
  });
});
