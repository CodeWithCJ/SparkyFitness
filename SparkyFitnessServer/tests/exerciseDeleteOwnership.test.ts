import { describe, it, expect, vi, beforeEach } from 'vitest';
import exerciseService from '../services/exerciseService.js';
import exerciseDb from '../models/exercise.js';

vi.mock('../models/exercise.js', () => ({
  default: {
    getExerciseOwnerId: vi.fn(),
    updateExercise: vi.fn(),
    getExerciseDeletionImpact: vi.fn(),
  },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

describe('deleteExercise ownership', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(['hide', 'delete', 'delete_with_history'] as const)(
    'refuses to %s an exercise someone else owns',
    async (mode) => {
      vi.mocked(exerciseDb.getExerciseOwnerId).mockResolvedValue('owner');

      await expect(
        exerciseService.deleteExercise('someone-else', 'exercise', mode)
      ).rejects.toThrow('Forbidden');
      expect(exerciseDb.updateExercise).not.toHaveBeenCalled();
      expect(exerciseDb.getExerciseDeletionImpact).not.toHaveBeenCalled();
    }
  );
});
