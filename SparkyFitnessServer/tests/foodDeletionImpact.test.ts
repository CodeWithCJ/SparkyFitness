import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFoodDeletionImpact } from '../models/food.js';
import { getClient, getSystemClient } from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

describe('getFoodDeletionImpact', () => {
  const app = {
    query: vi.fn(),
    release: vi.fn(),
    getTransactionStatus: () => 'I',
  };
  const system = { query: vi.fn(), release: vi.fn() };
  const entry = {
    id: 'mine',
    entry_date: '2026-07-01',
    meal_type_id: 'breakfast',
  };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getSystemClient).mockResolvedValue(
      system as unknown as Awaited<ReturnType<typeof getSystemClient>>
    );
    vi.mocked(getClient).mockResolvedValue(
      app as unknown as Awaited<ReturnType<typeof getClient>>
    );
  });

  function mockCallerReferences() {
    app.query
      .mockResolvedValueOnce({
        rows: [{ user_id: 'someone-else', shared_with_public: false }],
      })
      .mockResolvedValueOnce({ rows: [entry] })
      .mockResolvedValueOnce({
        rows: [{ meal_foods: '1', plans: '2', templates: '3' }],
      });
  }

  it('releases the caller connection before counting other accounts and returns only the caller’s diary rows', async () => {
    mockCallerReferences();
    system.query.mockResolvedValueOnce({
      rows: [
        {
          entries: '2',
          meal_foods: '3',
          plans: '4',
          templates: '5',
          other_links: '6',
        },
      ],
    });
    expect(await getFoodDeletionImpact('food', 'me')).toEqual({
      foodEntries: [{ ...entry, isCurrentUser: true }],
      foodEntriesCount: 3,
      mealFoodsCount: 4,
      mealPlansCount: 6,
      mealPlanTemplateAssignmentsCount: 8,
      currentUserReferences: 7,
      otherUserReferences: 20,
      totalReferences: 27,
      familySharedUsers: [],
      isPubliclyShared: false,
    });
    expect(app.release).toHaveBeenCalledBefore(vi.mocked(getSystemClient));
    expect(system.release).toHaveBeenCalledOnce();
    expect(app.release).toHaveBeenCalledOnce();
  });

  it('leaves both pools free on system query failure', async () => {
    mockCallerReferences();
    const failure = new Error('system read failed');
    system.query.mockRejectedValueOnce(failure);
    await expect(getFoodDeletionImpact('food', 'me')).rejects.toBe(failure);
    expect(system.release).toHaveBeenCalledOnce();
    expect(app.release).toHaveBeenCalledOnce();
  });

  it('releases a failed application read without borrowing a system connection', async () => {
    const failure = new Error('app read failed');
    app.query.mockRejectedValueOnce(failure);
    await expect(getFoodDeletionImpact('food', 'me')).rejects.toBe(failure);
    expect(getSystemClient).not.toHaveBeenCalled();
    expect(app.release).toHaveBeenCalledOnce();
  });
});
