import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
import authService from '../services/authService.js';
import errorHandler from '../middleware/errorHandler.js';
import userProfileRoutes from '../routes/auth/userProfileRoutes.js';

vi.mock('../services/authService.js', () => ({
  default: {
    updateUserProfile: vi.fn(),
  },
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticate: (req: any, _res: any, next: any) => {
    req.authenticatedUserId = 'test-user-id';
    req.userId = 'test-user-id';
    next();
  },
}));

vi.mock('multer', () => {
  const multer = () => ({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    single: () => (_req: any, _res: any, next: any) => next(),
  });
  multer.diskStorage = () => ({});
  return { default: multer };
});

const app = express();
app.use(express.json());
app.use('/api/identity', userProfileRoutes);
app.use(errorHandler);

describe('PUT /api/identity/profiles menstruation_status', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // @ts-expect-error TS(2339)
    authService.updateUserProfile.mockResolvedValue({ id: 'test-user-id' });
  });

  it.each(['menstruating', 'not_menstruating', 'postmenopausal', null])(
    'passes %s through to the service',
    async (status) => {
      const res = await request(app)
        .put('/api/identity/profiles')
        .send({ gender: 'female', menstruation_status: status });

      expect(res.statusCode).toBe(200);
      expect(authService.updateUserProfile).toHaveBeenCalledWith(
        'test-user-id',
        { gender: 'female', menstruation_status: status }
      );
    }
  );

  it('accepts an update without the field', async () => {
    const res = await request(app)
      .put('/api/identity/profiles')
      .send({ full_name: 'Test' });

    expect(res.statusCode).toBe(200);
    expect(authService.updateUserProfile).toHaveBeenCalledWith('test-user-id', {
      full_name: 'Test',
    });
  });

  it.each(['pregnant', '', 42])(
    'returns 400 for the invalid value %s',
    async (status) => {
      const res = await request(app)
        .put('/api/identity/profiles')
        .send({ menstruation_status: status });

      expect(res.statusCode).toBe(400);
      expect(res.body).toHaveProperty('error', 'Invalid request body');
      expect(res.body.details).toHaveProperty('menstruation_status');
      expect(authService.updateUserProfile).not.toHaveBeenCalled();
    }
  );
});
