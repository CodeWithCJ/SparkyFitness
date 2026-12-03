/**
 * GET /exercise-entries/:id answers the VO2 flag as a boolean and carries the
 * same `activity_sport` as the diary
 * lists, so the app's cardio session screen shows the VO2 max switch for
 * exactly the runs the report counts, whatever the entry is named.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import { getActivitySportsByEntryId } from '../services/exerciseEntryHistoryService.js';
import exerciseService from '../services/exerciseService.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../models/exerciseRepository', () => ({}));
vi.mock('../models/exercise', () => ({ default: {} }));
vi.mock('../models/exerciseEntry', () => ({
  default: {
    getExerciseEntryById: vi.fn(),
    getExerciseEntryOwnerId: vi.fn(),
  },
}));
vi.mock('../models/activityDetailsRepository', () => ({
  default: { getActivityDetailsByEntryOrPresetId: vi.fn(async () => []) },
}));
vi.mock('../models/exercisePresetEntryRepository.js', () => ({
  default: {},
}));
vi.mock('../models/userRepository', () => ({}));
vi.mock('../models/preferenceRepository', () => ({}));
vi.mock('../models/workoutPresetRepository', () => ({ default: {} }));
vi.mock('../config/logging', () => ({ log: vi.fn() }));
vi.mock('../integrations/wger/wgerService', () => ({}));
vi.mock('../integrations/nutritionix/nutritionixService', () => ({}));
vi.mock('../integrations/freeexercisedb/FreeExerciseDBService', () => ({}));
vi.mock('../models/measurementRepository', () => ({}));
vi.mock('../utils/imageDownloader', () => ({ downloadImage: vi.fn() }));
vi.mock('../services/CalorieCalculationService', () => ({ default: {} }));
vi.mock('../models/familyAccessRepository', () => ({
  checkFamilyAccessPermission: vi.fn(),
}));
vi.mock('../services/exerciseEntryHistoryService', () => ({
  getGroupedExerciseSessionById: vi.fn(),
  getGroupedExerciseSessionByIdWithClient: vi.fn(),
  getActivitySportsByEntryId: vi.fn(),
}));

const USER_ID = 'user-1';
const ENTRY_ID = 'entry-1';
const client = { query: vi.fn(), release: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getClient).mockResolvedValue(client as never);
  vi.mocked(exerciseEntryDb.getExerciseEntryOwnerId).mockResolvedValue(USER_ID);
  vi.mocked(exerciseEntryDb.getExerciseEntryById).mockResolvedValue({
    id: ENTRY_ID,
    exercise_name: 'Morning activity',
  } as never);
});

describe('getExerciseEntryById activity_sport', () => {
  it("adds the report's reading of the sport", async () => {
    vi.mocked(getActivitySportsByEntryId).mockResolvedValue(
      new Map([[ENTRY_ID, 'running']])
    );
    const entry = await exerciseService.getExerciseEntryById(USER_ID, ENTRY_ID);
    expect(getActivitySportsByEntryId).toHaveBeenCalledWith(client, [ENTRY_ID]);
    expect(entry).toMatchObject({ activity_sport: 'running' });
    expect(client.release).toHaveBeenCalled();
  });

  it('leaves it out for an entry the report would never count', async () => {
    vi.mocked(getActivitySportsByEntryId).mockResolvedValue(new Map());
    const entry = await exerciseService.getExerciseEntryById(USER_ID, ENTRY_ID);
    expect(entry).not.toHaveProperty('activity_sport');
  });

  it.each([
    [null, false],
    [undefined, false],
    [true, true],
  ])(
    'answers the stored VO2 flag %s as the boolean %s',
    async (stored, expected) => {
      vi.mocked(getActivitySportsByEntryId).mockResolvedValue(new Map());
      vi.mocked(exerciseEntryDb.getExerciseEntryById).mockResolvedValue({
        id: ENTRY_ID,
        exclude_from_vo2_estimate: stored,
      } as never);
      const entry = await exerciseService.getExerciseEntryById(
        USER_ID,
        ENTRY_ID
      );
      expect(entry).toMatchObject({ exclude_from_vo2_estimate: expected });
    }
  );
});
