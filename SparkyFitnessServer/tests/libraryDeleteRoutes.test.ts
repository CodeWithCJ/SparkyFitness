import { randomUUID } from 'node:crypto';
// @ts-expect-error TS(7016): This package does not include supertest types.
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, getSession } from './helpers/createTestApp.js';
import exerciseService from '../services/exerciseService.js';
import foodService from '../services/foodService.js';

vi.mock('../models/userRepository.js', () => ({
  default: { ensureUserInitialization: vi.fn() },
}));

const app = createTestApp();
const userId = randomUUID();
const id = randomUUID();
const date = '2026-12-25';
const result = { status: 'deleted', message: 'Deleted' };
const deleteFood = vi
  .spyOn(foodService, 'deleteFood')
  .mockResolvedValue(result);
const deleteExercise = vi
  .spyOn(exerciseService, 'deleteExercise')
  .mockResolvedValue(result);

describe.each([
  { path: '/api/foods', dateParam: 'currentClientDate', remove: deleteFood },
  { path: '/api/exercises', dateParam: 'clientDate', remove: deleteExercise },
])('DELETE $path/:id', ({ path, dateParam, remove }) => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({
      user: { id: userId, lastLoginAt: new Date() },
    });
  });

  it.each([
    'forceDelete=true',
    'forceDelete=false',
    'forceDelete=',
    'forceDelete=true&forceDelete=false',
    'forceDelete=false&mode=delete_with_history',
    'forceDelete=true&mode=hide',
  ])(
    'rejects the retired parameter before deleting anything (%s)',
    async (query) => {
      const response = await request(app)
        .delete(`${path}/${id}?${query}`)
        .expect(400);
      expect(response.body.error).toMatch(/forceDelete.*mode/);
      expect(remove).not.toHaveBeenCalled();
    }
  );

  it.each(['mode=unknown', 'mode=hide&mode=delete'])(
    'rejects invalid modes (%s)',
    async (query) => {
      await request(app).delete(`${path}/${id}?${query}`).expect(400);
      expect(remove).not.toHaveBeenCalled();
    }
  );

  it.each([undefined, 'hide', 'delete', 'delete_with_history'])(
    'keeps the client date and passes the selected mode (%s)',
    async (mode) => {
      await request(app)
        .delete(`${path}/${id}`)
        .query({ [dateParam]: date, mode })
        .expect(200, result);
      expect(remove).toHaveBeenCalledExactlyOnceWith(
        userId,
        id,
        mode ?? 'delete',
        date
      );
    }
  );
});
