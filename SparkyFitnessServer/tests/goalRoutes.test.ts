import { randomUUID } from 'node:crypto';
// @ts-expect-error TS(7016): This package does not include supertest types.
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, getSession } from './helpers/createTestApp.js';
import goalService from '../services/goalService.js';

vi.mock('../models/userRepository.js', () => ({
  default: { ensureUserInitialization: vi.fn() },
}));
vi.mock('../services/goalService.js');

const app = createTestApp();
const userId = randomUUID();
const date = '2026-12-25';
const end = '2026-12-26';
const timeline = { p_start_date: date, p_cascade: false, p_calories: 2000 };

describe('goal route registration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({
      user: { id: userId, lastLoginAt: new Date() },
    });
  });

  it.each([`by-date/${date}`, `for-date?date=${date}&end_date=${end}`])(
    'returns 404 for GET /api/user-goals/%s without reading goals',
    async (path) => {
      await request(app).get(`/api/user-goals/${path}`).expect(404);
      expect(goalService.getUserGoals).not.toHaveBeenCalled();
      expect(goalService.getUserGoalsForRange).not.toHaveBeenCalled();
    }
  );

  it('returns 404 for the retired POST without changing the timeline', async () => {
    await request(app)
      .post('/api/user-goals/manage-timeline')
      .send(timeline)
      .expect(404);
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
  });

  it('still reads adjusted daily goals by date', async () => {
    const result = { calories: 2000 };
    vi.mocked(goalService.getUserGoals).mockResolvedValue(result);
    await request(app)
      .get(`/api/goals/by-date/${date}?adjust=true`)
      .expect(200, result);
    expect(goalService.getUserGoals).toHaveBeenCalledWith(
      userId,
      date,
      undefined,
      true
    );
  });

  it('still reads a goal range with the original query parameters', async () => {
    const result = { [date]: { calories: 2000 }, [end]: { calories: 2100 } };
    vi.mocked(goalService.getUserGoalsForRange).mockResolvedValue(result);
    await request(app)
      .get(`/api/goals/for-date?date=${date}&end_date=${end}`)
      .expect(200, result);
    expect(goalService.getUserGoalsForRange).toHaveBeenCalledWith(
      userId,
      date,
      end,
      false
    );
  });

  it('still saves the timeline exactly once for the signed-in user', async () => {
    const result = { message: 'Saved' };
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue(result);
    await request(app)
      .post('/api/goals/manage-timeline')
      .send(timeline)
      .expect(200, result);
    expect(goalService.manageGoalTimeline).toHaveBeenCalledExactlyOnceWith(
      userId,
      timeline
    );
  });
});
