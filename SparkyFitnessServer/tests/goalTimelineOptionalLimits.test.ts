import { vi, beforeEach, describe, expect, it } from 'vitest';
import goalService from '../services/goalService.js';
import goalRepository from '../models/goalRepository.js';
import customNutrientService from '../services/customNutrientService.js';

vi.mock('../models/goalRepository');
vi.mock('../utils/timezoneLoader');
vi.mock('../services/customNutrientService');

const userId = 'user-123';
const testDate = '2026-06-22';

describe('manageGoalTimeline optional caffeine/alcohol limits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(customNutrientService.getCustomNutrients).mockResolvedValue([]);
  });

  const saved = async (field: 'caffeine_mg' | 'alcohol_g', value: unknown) => {
    await goalService.manageGoalTimeline(userId, {
      p_start_date: testDate,
      p_cascade: false,
      p_calories: 2000,
      [`p_${field}`]: value,
    });
    return vi.mocked(goalRepository.upsertGoal).mock.calls[0][0][field];
  };

  describe.each(['caffeine_mg', 'alcohol_g'] as const)('%s', (field) => {
    it.each([undefined, null, '', '   '])(
      'stores a missing limit (%j) as null, not 0',
      async (value) => {
        expect(await saved(field, value)).toBeNull();
      }
    );

    it('keeps an intentional zero', async () => {
      expect(await saved(field, 0)).toBe(0);
    });

    it('stores a numeric string as a number', async () => {
      expect(await saved(field, '300')).toBe(300);
    });
  });
});

describe('manageGoalTimeline added sugars ceiling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(customNutrientService.getCustomNutrients).mockResolvedValue([]);
  });

  const saved = async (extra: Record<string, unknown>) => {
    await goalService.manageGoalTimeline(userId, {
      p_start_date: testDate,
      p_cascade: false,
      p_calories: 2000,
      ...extra,
    });
    return vi.mocked(goalRepository.upsertGoal).mock.calls[0][0].added_sugars;
  };

  it('leaves the field out when an older client omits it', async () => {
    expect(await saved({})).toBeUndefined();
  });

  it.each([null, ''])(
    'clears the ceiling for an explicit %j',
    async (value) => {
      expect(await saved({ p_added_sugars: value })).toBeNull();
    }
  );

  it('keeps an intentional zero', async () => {
    expect(await saved({ p_added_sugars: 0 })).toBe(0);
  });
});

/**
 * A cascade deletes the goal rows from the start day on before inserting the
 * new one, so a ceiling an older client leaves out must be carried over by
 * the service, not by the upsert's on-conflict preservation.
 */
describe('manageGoalTimeline cascade keeps omitted ceilings', () => {
  const FUTURE_DAY = '2099-01-05';
  const STORED_ADDED_SUGARS = 25;
  const STORED_STEPS = 8000;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(customNutrientService.getCustomNutrients).mockResolvedValue([]);
  });

  const cascade = async (extra: Record<string, unknown>) => {
    await goalService.manageGoalTimeline(userId, {
      p_start_date: FUTURE_DAY,
      p_cascade: true,
      p_calories: 2000,
      ...extra,
    });
    return vi.mocked(goalRepository.upsertGoal).mock.calls[0][0];
  };

  it('carries the ceiling and steps in force into the replacement row', async () => {
    vi.mocked(goalRepository.getMostRecentGoalBeforeDate).mockResolvedValue({
      added_sugars: STORED_ADDED_SUGARS,
      target_steps: STORED_STEPS,
    });

    expect(await cascade({})).toMatchObject({
      added_sugars: STORED_ADDED_SUGARS,
      target_steps: STORED_STEPS,
    });
  });

  it('still clears the ceiling for an explicit null', async () => {
    vi.mocked(goalRepository.getGoalByDate).mockResolvedValue({
      added_sugars: STORED_ADDED_SUGARS,
    });

    expect(
      (await cascade({ p_added_sugars: null, p_target_steps: 9000 }))
        .added_sugars
    ).toBeNull();
  });
});
