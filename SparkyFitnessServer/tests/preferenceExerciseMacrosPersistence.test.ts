import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import preferenceRepository from '../models/preferenceRepository.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
const query =
  vi.fn<(sql: string, params: unknown[]) => Promise<{ rows: object[] }>>();
beforeEach(() => {
  vi.clearAllMocks();
  query.mockResolvedValue({ rows: [{ user_id: 'user-1' }] });
  vi.mocked(getClient).mockResolvedValue({
    query,
    release: vi.fn(),
  } as unknown as Awaited<ReturnType<typeof getClient>>);
});

describe('calorie cycling preference persistence', () => {
  it('writes both settings on update and upsert, keeping them when omitted', async () => {
    const offsets = [0, 15, 0, 15, 0, 15, 0];
    await preferenceRepository.updateUserPreferences('user-1', {
      calorie_cycling_mode: 'training_rest',
      calorie_cycling_offsets: offsets,
    });
    await preferenceRepository.upsertUserPreferences({
      user_id: 'user-1',
      calorie_cycling_mode: 'training_rest',
      calorie_cycling_offsets: offsets,
    });
    await preferenceRepository.updateUserPreferences('user-1', {});
    const [update, upsert, omitted] = query.mock.calls;
    for (const [sql, params] of [update, upsert]) {
      expect(sql).toContain('calorie_cycling_mode = COALESCE($63,');
      expect(sql).toContain(
        'calorie_cycling_offsets = COALESCE($64::smallint[],'
      );
      expect(params[62]).toBe('training_rest');
      expect(params[63]).toEqual(offsets);
    }
    expect(omitted[1][62]).toBeUndefined();
    expect(omitted[1][63]).toBeUndefined();
  });
});

describe('exercise macro preference persistence', () => {
  it.each([true, false, undefined])(
    'preserves %s on update/upsert',
    async (value) => {
      await preferenceRepository.updateUserPreferences('user-1', {
        adjust_macros_with_exercise: value,
      });
      await preferenceRepository.upsertUserPreferences({
        user_id: 'user-1',
        adjust_macros_with_exercise: value,
      });
      for (const [sql, params] of query.mock.calls) {
        expect(sql).toContain('adjust_macros_with_exercise = COALESCE($60,');
        expect(params[59]).toBe(value);
      }
    }
  );

  it.each([
    [true, false],
    [false, true],
    [true, undefined],
    [undefined, true],
  ])(
    'saves macro adjustment %s independently of Move ring %s',
    async (adjustMacros, useMoveRing) => {
      const preferences = {
        adjust_macros_with_exercise: adjustMacros,
        use_move_ring_active_calories: useMoveRing,
      };
      await preferenceRepository.updateUserPreferences('user-1', preferences);
      await preferenceRepository.upsertUserPreferences({
        user_id: 'user-1',
        ...preferences,
      });

      for (const [sql, params] of query.mock.calls) {
        expect(sql).toContain('use_move_ring_active_calories = COALESCE($59,');
        expect(sql).toContain('adjust_macros_with_exercise = COALESCE($60,');
        expect(params[58]).toBe(useMoveRing);
        expect(params[59]).toBe(adjustMacros);
      }
    }
  );
});

describe('exercise split and breastfeeding persistence', () => {
  it('keeps omitted values and clears the date and own number on null', async () => {
    await preferenceRepository.updateUserPreferences('user-1', {
      exercise_macro_split_mode: 'custom',
      exercise_macro_split: [0, 50, 50],
      breastfeeding_mode: 'partial',
      breastfeeding_baby_birth_date: null,
      breastfeeding_kcal_override: null,
    });
    await preferenceRepository.upsertUserPreferences({ user_id: 'user-1' });
    const [update, upsert] = query.mock.calls;
    expect(update[0]).toContain('exercise_macro_split_mode = COALESCE($78,');
    expect(update[0]).toContain('CASE WHEN $82 THEN $81::date');
    expect(update[0]).toContain('CASE WHEN $84 THEN $83::smallint');
    expect(update[1].slice(77, 84)).toEqual([
      'custom',
      [0, 50, 50],
      'partial',
      null,
      true,
      null,
      true,
    ]);
    expect(upsert[1].slice(77, 84)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      false,
      undefined,
      false,
    ]);
  });
});

it('saves the workout refuel percentage and keeps an omitted one', async () => {
  await preferenceRepository.updateUserPreferences('user-1', {
    workout_refuel_percentage: 50,
  });
  await preferenceRepository.upsertUserPreferences({ user_id: 'user-1' });
  const [update, upsert] = query.mock.calls;
  for (const [sql, params] of [update, upsert]) {
    expect(sql).toContain('workout_refuel_percentage = COALESCE($91,');
    expect(params).toHaveLength(92);
  }
  expect(update[1][90]).toBe(50);
  expect(upsert[1][90]).toBeUndefined();
});
