import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'.
import request from 'supertest';
import express from 'express';
import measurementService from '../services/measurementService.js';
import errorHandler from '../middleware/errorHandler.js';
import measurementRoutes from '../routes/measurementRoutes.js';
import { canAccessUserData } from '../utils/permissionUtils.js';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const DELEGATE_ID = '22222222-2222-4222-8222-222222222222';
const ROUTINE_ID = '123e4567-e89b-12d3-a456-426614174000';

vi.mock('../services/measurementService.js', () => ({
  default: {
    getRoutinesForDay: vi.fn(),
    logRoutine: vi.fn(),
  },
}));

vi.mock('../utils/permissionUtils.js', () => ({
  canAccessUserData: vi.fn(),
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: {
      headers: Record<string, string | undefined>;
      userId?: string;
      authenticatedUserId?: string;
      originalUserId?: string;
    },
    _res: unknown,
    next: () => void
  ) => {
    const delegate = req.headers['x-test-delegate'];
    req.userId = OWNER_ID;
    req.authenticatedUserId =
      typeof delegate === 'string' ? delegate : OWNER_ID;
    req.originalUserId = req.authenticatedUserId;
    next();
  },
  isAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const app = express();
app.use(express.json());
app.use('/api/measurements', measurementRoutes);
app.use(errorHandler);

describe('Routine routes permission gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('denies a delegate without checkin permission on the day route', async () => {
    vi.mocked(canAccessUserData).mockResolvedValue(false);

    const res = await request(app)
      .get('/api/measurements/routines?date=2026-06-26')
      .set('x-test-delegate', DELEGATE_ID);

    expect(res.statusCode).toBe(403);
    expect(canAccessUserData).toHaveBeenCalledWith(
      OWNER_ID,
      'checkin_read',
      DELEGATE_ID
    );
    expect(measurementService.getRoutinesForDay).not.toHaveBeenCalled();
  });

  it('denies a delegate without checkin permission on the tick route', async () => {
    vi.mocked(canAccessUserData).mockResolvedValue(false);

    const res = await request(app)
      .put(`/api/measurements/routines/${ROUTINE_ID}/log`)
      .set('x-test-delegate', DELEGATE_ID)
      .send({ date: '2026-06-26', done: true });

    expect(res.statusCode).toBe(403);
    expect(canAccessUserData).toHaveBeenCalledWith(
      OWNER_ID,
      'checkin',
      DELEGATE_ID
    );
    expect(measurementService.logRoutine).not.toHaveBeenCalled();
  });

  it('allows a delegate with checkin permission to read and tick', async () => {
    vi.mocked(canAccessUserData).mockResolvedValue(true);
    vi.mocked(measurementService.getRoutinesForDay).mockResolvedValue({
      date: '2026-06-26',
      routines: [],
    } as never);
    vi.mocked(measurementService.logRoutine).mockResolvedValue({
      id: ROUTINE_ID,
      date: '2026-06-26',
      done: true,
      routine: null,
    });

    const read = await request(app)
      .get('/api/measurements/routines?date=2026-06-26')
      .set('x-test-delegate', DELEGATE_ID);
    expect(read.statusCode).toBe(200);
    expect(measurementService.getRoutinesForDay).toHaveBeenCalledWith(
      DELEGATE_ID,
      OWNER_ID,
      '2026-06-26'
    );

    const tick = await request(app)
      .put(`/api/measurements/routines/${ROUTINE_ID}/log`)
      .set('x-test-delegate', DELEGATE_ID)
      .send({ date: '2026-06-26', done: true });
    expect(tick.statusCode).toBe(200);
    expect(measurementService.logRoutine).toHaveBeenCalledWith(
      OWNER_ID,
      ROUTINE_ID,
      '2026-06-26',
      true
    );
  });
});
