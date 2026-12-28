import { describe, expect, it } from 'vitest';
import {
  manageExerciseInput,
  manageExerciseSchema,
} from '../ai/tools/schemas/exercise.js';

/**
 * The MCP adapter validates raw tool arguments against the FLAT schema
 * (`manageExerciseInput`) before execute() re-parses them with the
 * discriminated union (`manageExerciseSchema`). A field missing from the flat
 * schema is silently stripped by zod, so both layers are asserted here: a
 * field that only exists in the union can never reach the handler.
 */
describe('create_exercise: every attribute is settable through the MCP tool', () => {
  const base = { action: 'create_exercise', name: 'ZZ-HERMES-TEST-Schema' };

  it('the flat input schema declares all the new fields', () => {
    const keys = Object.keys(manageExerciseInput.shape);
    for (const key of [
      'force',
      'level',
      'mechanic',
      'equipment',
      'primary_muscles',
      'secondary_muscles',
      'instructions',
      'images',
      'shared_with_public',
    ]) {
      expect(keys).toContain(key);
    }
  });

  it('survives the flat schema without losing the new fields', () => {
    const parsed = manageExerciseInput.safeParse({
      ...base,
      force: 'Push',
      level: 'Intermediate',
      mechanic: 'Compound',
      equipment: 'barbell, dumbbell',
      primary_muscles: ['chest', 'triceps'],
      secondary_muscles: 'abdominals',
      instructions: ['Lie on the bench', 'Press the bar'],
      images: ['https://example.com/bench.png'],
      shared_with_public: true,
    });
    expect(parsed.success).toBe(true);
    // A non-strict flat schema would drop these keys here.
    expect(parsed.success && parsed.data.primary_muscles).toBeDefined();
  });

  it('normalises force/level/mechanic to the stored lowercase values', () => {
    const result = manageExerciseSchema.safeParse({
      ...base,
      force: '  PUSH ',
      level: 'Expert',
      mechanic: 'ISOLATION',
    });
    expect(result.success).toBe(true);
    if (result.success && result.data.action === 'create_exercise') {
      expect(result.data.force).toBe('push');
      expect(result.data.level).toBe('expert');
      expect(result.data.mechanic).toBe('isolation');
    }
  });

  it('accepts the canonical stored spellings', () => {
    for (const force of ['pull', 'push', 'static']) {
      expect(
        manageExerciseSchema.safeParse({
          ...base,
          name: `${base.name}-${force}`,
          force,
        }).success
      ).toBe(true);
    }
    for (const level of ['beginner', 'intermediate', 'expert']) {
      expect(
        manageExerciseSchema.safeParse({
          ...base,
          name: `${base.name}-${level}`,
          level,
        }).success
      ).toBe(true);
    }
    for (const mechanic of ['isolation', 'compound']) {
      expect(
        manageExerciseSchema.safeParse({
          ...base,
          name: `${base.name}-${mechanic}`,
          mechanic,
        }).success
      ).toBe(true);
    }
  });

  it('rejects a value outside the closed lists', () => {
    expect(
      manageExerciseSchema.safeParse({ ...base, force: 'explosive' }).success
    ).toBe(false);
    expect(
      manageExerciseSchema.safeParse({ ...base, level: 'advanced' }).success
    ).toBe(false);
    expect(
      manageExerciseSchema.safeParse({ ...base, mechanic: 'hybrid' }).success
    ).toBe(false);
  });

  it('accepts muscles as an array or a comma-separated string', () => {
    const fromArray = manageExerciseSchema.safeParse({
      ...base,
      primary_muscles: ['chest', 'triceps'],
    });
    const fromCsv = manageExerciseSchema.safeParse({
      ...base,
      primary_muscles: 'chest, triceps',
    });
    expect(fromArray.success).toBe(true);
    expect(fromCsv.success).toBe(true);
    if (fromArray.success && fromArray.data.action === 'create_exercise') {
      expect(fromArray.data.primary_muscles).toEqual(['chest', 'triceps']);
    }
    if (fromCsv.success && fromCsv.data.action === 'create_exercise') {
      expect(fromCsv.data.primary_muscles).toEqual(['chest', 'triceps']);
    }
  });

  it('accepts instructions as an array or newline-separated text', () => {
    const fromArray = manageExerciseSchema.safeParse({
      ...base,
      instructions: ['Step 1', 'Step 2'],
    });
    const fromText = manageExerciseSchema.safeParse({
      ...base,
      instructions: 'Step 1\nStep 2',
    });
    expect(fromArray.success).toBe(true);
    expect(fromText.success).toBe(true);
    if (fromText.success && fromText.data.action === 'create_exercise') {
      expect(fromText.data.instructions).toEqual(['Step 1', 'Step 2']);
    }
  });
});

describe('update_exercise: the same attributes are settable', () => {
  const base = {
    action: 'update_exercise',
    exercise_id: '22222222-2222-4222-8222-222222222222',
  };

  it('normalises force/level/mechanic like create_exercise does', () => {
    const result = manageExerciseSchema.safeParse({
      ...base,
      force: ' Pull ',
      level: 'EXPERT',
      mechanic: 'Isolation',
    });
    expect(result.success).toBe(true);
    if (result.success && result.data.action === 'update_exercise') {
      expect(result.data.force).toBe('pull');
      expect(result.data.level).toBe('expert');
      expect(result.data.mechanic).toBe('isolation');
    }
  });

  it('takes instructions as text or a list, and images, and sharing', () => {
    const fromText = manageExerciseSchema.safeParse({
      ...base,
      instructions: 'Step 1\nStep 2',
      images: ['https://example.com/a.png'],
      shared_with_public: false,
    });
    expect(fromText.success).toBe(true);
    if (fromText.success && fromText.data.action === 'update_exercise') {
      expect(fromText.data.instructions).toEqual(['Step 1', 'Step 2']);
      expect(fromText.data.images).toEqual(['https://example.com/a.png']);
      expect(fromText.data.shared_with_public).toBe(false);
    }
  });

  it('accepts an empty list, which clears the saved one', () => {
    const result = manageExerciseSchema.safeParse({
      ...base,
      instructions: [],
      images: [],
    });
    expect(result.success).toBe(true);
    if (result.success && result.data.action === 'update_exercise') {
      expect(result.data.instructions).toEqual([]);
      expect(result.data.images).toEqual([]);
    }
  });

  it('still refuses a value outside the closed lists', () => {
    expect(
      manageExerciseSchema.safeParse({ ...base, force: 'sideways' }).success
    ).toBe(false);
    expect(
      manageExerciseSchema.safeParse({ ...base, level: 'advanced' }).success
    ).toBe(false);
    expect(
      manageExerciseSchema.safeParse({ ...base, mechanic: 'hybrid' }).success
    ).toBe(false);
  });
});

describe('Free Exercise DB actions', () => {
  it('search_free_exercise_db is declared in both layers', () => {
    expect(Object.keys(manageExerciseInput.shape)).toContain('searchTerm');
    expect(
      manageExerciseSchema.safeParse({
        action: 'search_free_exercise_db',
        searchTerm: 'bench press',
        muscleGroup: 'chest',
        equipment: 'barbell',
      }).success
    ).toBe(true);
  });

  it('import_free_exercise_db carries a non-UUID id of its own', () => {
    // `exercise_id` is typed as a uuid in the flat schema, so a free-exercise-db
    // slug can never travel through it.
    expect(
      manageExerciseInput.safeParse({
        action: 'import_free_exercise_db',
        free_exercise_db_id: 'Barbell_Bench_Press',
      }).success
    ).toBe(true);
    expect(
      manageExerciseSchema.safeParse({
        action: 'import_free_exercise_db',
        free_exercise_db_id: 'Barbell_Bench_Press',
      }).success
    ).toBe(true);
    expect(
      manageExerciseSchema.safeParse({
        action: 'import_free_exercise_db',
        exercise_id: 'Barbell_Bench_Press',
      }).success
    ).toBe(false);
  });
});
