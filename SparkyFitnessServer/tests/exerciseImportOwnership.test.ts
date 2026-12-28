import { afterEach, describe, expect, it } from 'vitest';
import {
  isExerciseAdopted,
  markExerciseRollbackOwned,
  noteExerciseAdopted,
  releaseExerciseRollbackOwnership,
} from '../utils/exerciseImportOwnership.js';

describe('exercise import ownership', () => {
  const touched: string[] = [];
  const rollbackOwned = (exerciseId: string) => {
    touched.push(exerciseId);
    markExerciseRollbackOwned(exerciseId);
  };

  afterEach(() => {
    for (const exerciseId of touched.splice(0)) {
      releaseExerciseRollbackOwnership(exerciseId);
    }
  });

  it('protects an exercise a running import may still take back', () => {
    rollbackOwned('ex-1');

    expect(noteExerciseAdopted('ex-1')).toBe(true);
    expect(isExerciseAdopted('ex-1')).toBe(true);
  });

  it('leaves alone an exercise no running import can roll back', () => {
    expect(noteExerciseAdopted('ex-not-owned')).toBe(false);
    expect(isExerciseAdopted('ex-not-owned')).toBe(false);
  });

  it('forgets an exercise as soon as its import is done', () => {
    rollbackOwned('ex-2');
    noteExerciseAdopted('ex-2');

    releaseExerciseRollbackOwnership('ex-2');

    expect(isExerciseAdopted('ex-2')).toBe(false);
    // With the import over, a later row is nobody's rollback to make: a stale
    // mark must not shield a future exercise.
    expect(noteExerciseAdopted('ex-2')).toBe(false);
  });
});
