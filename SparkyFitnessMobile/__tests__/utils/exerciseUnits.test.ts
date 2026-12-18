import { presetInventory, warmupBarWeightKg } from '@workspace/shared';
import {
  exerciseDistanceUnit,
  exerciseWeightUnit,
  inventoryForExerciseUnit,
  toggleWorkoutUnits,
  warmupInventoryForExerciseUnit,
  WORKOUT_UNITS_KEY,
} from '../../src/utils/exerciseUnits';

describe('exerciseUnits', () => {
  it('falls back to the preference when the workout has no switch', () => {
    expect(exerciseWeightUnit({}, 'e1', 'kg')).toBe('kg');
    expect(exerciseWeightUnit(undefined, 'e1', 'lbs')).toBe('lbs');
    expect(
      exerciseDistanceUnit({ e1: { distance: 'miles' } }, 'e1', 'km')
    ).toBe('miles');
  });

  it('resolves entry override, then workout override, then preference', () => {
    const units = {
      [WORKOUT_UNITS_KEY]: { weight: 'lbs' as const },
      e2: { weight: 'kg' as const },
    };
    expect(exerciseWeightUnit(units, 'e1', 'kg')).toBe('lbs');
    expect(exerciseWeightUnit(units, 'e2', 'kg')).toBe('kg');
    expect(exerciseDistanceUnit(units, 'e1', 'km')).toBe('km');
  });

  it('switches the whole workout and back to the preference', () => {
    const once = toggleWorkoutUnits({}, 'e1', ['weight'], 'kg', 'km');
    expect(once).toEqual({ [WORKOUT_UNITS_KEY]: { weight: 'lbs' } });
    expect(exerciseWeightUnit(once, 'e2', 'kg')).toBe('lbs');
    expect(toggleWorkoutUnits(once, 'e2', ['weight'], 'kg', 'km')).toEqual({});
  });

  it('keeps the other kind, clears per-exercise overrides and does not mutate', () => {
    const before = {
      [WORKOUT_UNITS_KEY]: { distance: 'miles' as const },
      e2: { weight: 'lbs' as const },
    };
    const next = toggleWorkoutUnits(before, 'e1', ['weight'], 'kg', 'km');
    expect(next).toEqual({
      [WORKOUT_UNITS_KEY]: { distance: 'miles', weight: 'lbs' },
    });
    expect(before.e2).toEqual({ weight: 'lbs' });
  });

  it('flips a carry pair together', () => {
    expect(
      toggleWorkoutUnits({}, 'e1', ['weight', 'distance'], 'kg', 'km')
    ).toEqual({ [WORKOUT_UNITS_KEY]: { weight: 'lbs', distance: 'miles' } });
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

    it('keeps a remembered bar from the saved kg plates for an exercise shown in lb', () => {
      const saved = presetInventory('kg');
      saved.bars = [
        ...saved.bars,
        { id: 'ssb', name: 'Safety squat bar', kind: 'barbell', weight: 25 },
      ];
      const link = { bar_id: 'ssb', gym_machine_id: null };
      const inventory = warmupInventoryForExerciseUnit(
        saved,
        'lbs',
        'kg',
        link
      );
      expect(inventory).toBe(saved);
      expect(warmupBarWeightKg(['barbell'], inventory, link)).toBe(25);
    });
  });
});
