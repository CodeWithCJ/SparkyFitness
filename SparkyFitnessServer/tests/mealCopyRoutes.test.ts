import { randomUUID } from 'node:crypto';
import express from 'express';
// @ts-expect-error TS(7016): This package does not include supertest types.
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import mealCopies from '../routes/v2/mealCopyRoutes.js';
import { createOrReplayMealCopy } from '../services/mealCopyService.js';
import { clearUserTdeeCache } from '../services/AdaptiveTdeeService.js';
import { canAccessUserData } from '../utils/permissionUtils.js';
import errorHandler from '../middleware/errorHandler.js';

vi.mock(import('../services/mealCopyService.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  createOrReplayMealCopy: vi.fn(),
}));
vi.mock('../services/AdaptiveTdeeService.js', () => ({
  clearUserTdeeCache: vi.fn(),
}));
vi.mock('../utils/permissionUtils.js', () => ({ canAccessUserData: vi.fn() }));

const owner = randomUUID();
const actor = randomUUID();
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.userId = owner;
  req.originalUserId = actor;
  next();
});
app.use('/api/v2/meal-copies', mealCopies);
app.use(errorHandler);

const id = randomUUID();
const meal = {
  kind: 'meal',
  client_id: randomUUID(),
  expectedOwnerId: owner,
  sourceDate: '2026-10-01',
  sourceMealTypeId: id,
  targetMealTypeId: id,
  targetDates: ['2026-10-02'],
};
const day = {
  kind: 'day',
  client_id: randomUUID(),
  expectedOwnerId: owner,
  sourceDate: meal.sourceDate,
  targetDate: '2026-10-02',
};
const entries = { ...day, kind: 'entries', targetMealTypeId: id };
const post = (payload: unknown) =>
  request(app).post('/api/v2/meal-copies').send(payload);

describe('v2 meal copies', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(canAccessUserData).mockResolvedValue(true);
    vi.mocked(createOrReplayMealCopy).mockResolvedValue({
      copied: 1,
      skippedEmpty: 0,
      replayed: false,
    });
  });

  it('advertises support without attempting a write', async () => {
    await request(app)
      .get('/api/v2/meal-copies/capabilities')
      .expect(200, { atomic: true, entries: true });
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
  });
  it('requires diary read permission to check capabilities', async () => {
    vi.mocked(canAccessUserData).mockResolvedValue(false);
    await request(app).get('/api/v2/meal-copies/capabilities').expect(403);
    expect(canAccessUserData).toHaveBeenCalledWith(owner, 'diary_read', actor);
  });
  it('reports a switched diary even if the delegate can only read the new one', async () => {
    vi.mocked(canAccessUserData).mockImplementation(
      async (_owner, permission) => permission === 'diary_read'
    );
    const response = await post({
      ...meal,
      expectedOwnerId: randomUUID(),
    }).expect(409);
    expect(response.body.code).toBe('DIARY_OWNER_CHANGED');
    expect(canAccessUserData).not.toHaveBeenCalled();
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
    expect(clearUserTdeeCache).not.toHaveBeenCalled();
  });
  it('keeps the active diary and actor separate and invalidates only the affected owner', async () => {
    await post({ ...meal, expectedOwnerId: owner.toUpperCase() }).expect(201, {
      copied: 1,
      skippedEmpty: 0,
      replayed: false,
    });
    expect(canAccessUserData).toHaveBeenCalledWith(owner, 'diary', actor);
    expect(createOrReplayMealCopy).toHaveBeenCalledWith(owner, actor, {
      ...meal,
      useCurrentTime: false,
    });
    expect(clearUserTdeeCache).toHaveBeenCalledExactlyOnceWith(owner);
  });
  it('clears the local diary owner cache when replaying a nonempty copy', async () => {
    // A different server may have handled the original write.
    const replay = { copied: 1, skippedEmpty: 0, replayed: true };
    vi.mocked(createOrReplayMealCopy).mockResolvedValueOnce(replay);
    await post(meal).expect(200, replay);
    expect(clearUserTdeeCache).toHaveBeenCalledExactlyOnceWith(owner);
  });
  it('reports a completed empty copy and its replay without invalidation', async () => {
    const result = { copied: 0, skippedEmpty: 1, replayed: false };
    const replay = { ...result, replayed: true };
    vi.mocked(createOrReplayMealCopy)
      .mockResolvedValueOnce(result)
      .mockResolvedValueOnce(replay);
    await post(meal).expect(201, result);
    await post(meal).expect(200, replay);
    expect(clearUserTdeeCache).not.toHaveBeenCalled();
  });
  it('requires permission to manage this diary', async () => {
    vi.mocked(canAccessUserData).mockResolvedValue(false);
    await post(day).expect(403);
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
  });
  it('rechecks diary permission before replaying a committed request', async () => {
    await post(day).expect(201);
    vi.mocked(canAccessUserData).mockResolvedValue(false);
    await post(day).expect(403);
    expect(createOrReplayMealCopy).toHaveBeenCalledTimes(1);
    expect(clearUserTdeeCache).toHaveBeenCalledTimes(1);
  });
  it.each([400, 409])(
    'passes through service rejection %i without invalidation',
    async (statusCode) => {
      vi.mocked(createOrReplayMealCopy).mockRejectedValueOnce(
        Object.assign(new Error('Rejected'), { statusCode })
      );
      await post(day).expect(statusCode);
      expect(clearUserTdeeCache).not.toHaveBeenCalled();
    }
  );
  it('normalizes IDs for a selection, including a second serving in the same slot', async () => {
    await post({
      ...entries,
      targetDate: meal.sourceDate,
      foodEntryIds: [id, id.toUpperCase()],
    }).expect(201);
    expect(createOrReplayMealCopy).toHaveBeenCalledWith(owner, actor, {
      ...entries,
      targetDate: meal.sourceDate,
      foodEntryIds: [id],
      loggedMealIds: [],
      useCurrentTime: false,
    });
  });

  it.each([
    entries,
    { ...entries, foodEntryIds: ['invalid'] },
    { ...entries, loggedMealIds: [id], mealTypeIds: [id] },
    { ...meal, expectedOwnerId: undefined },
    { ...day, expectedOwnerId: undefined },
    { ...meal, expectedOwnerId: 'bad' },
    { ...meal, client_id: undefined },
    { ...meal, client_id: 'bad' },
    { ...meal, sourceDate: '2026-02-29' },
    { ...meal, targetDates: [] },
    { ...meal, targetDates: ['2026-10-01'] },
    { ...day, targetDate: day.sourceDate },
    { ...meal, targetDates: ['2026-10-02', '2026-10-02'] },
    {
      ...meal,
      targetDates: Array.from({ length: 32 }, (_, i) =>
        i === 31 ? '2026-12-01' : '2026-10-' + String(i + 1).padStart(2, '0')
      ),
      sourceDate: '2026-09-30',
    },
    {
      ...meal,
      useCurrentTime: true,
      targetDates: ['2026-10-02', '2026-10-03'],
    },
    { ...meal, useCurrentTime: true, copyTimezone: 'bogus' },
    { ...meal, sourceMealTypeId: 'breakfast' },
    { ...day, mealTypeIds: [] },
    { ...day, mealTypeIds: [id, id.toUpperCase()] },
    { ...day, targetDates: ['2026-10-02'] },
    { ...day, user_id: actor },
  ])(
    'rejects malformed or ambiguous selections before writing %#',
    async (body) => {
      await post(body).expect(400);
      expect(canAccessUserData).not.toHaveBeenCalled();
      expect(createOrReplayMealCopy).not.toHaveBeenCalled();
    }
  );
});
