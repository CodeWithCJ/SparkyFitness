import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
// @ts-expect-error TS(7016): supertest does not publish declarations in this workspace
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import adminRoutes from '../routes/adminRoutes.js';
import errorHandler from '../middleware/errorHandler.js';
import userRepository from '../models/userRepository.js';
import { logAdminAction } from '../services/authService.js';

const ADMIN = 'admin-1';
const FAMILY = 'family-1'; // the account the admin switched into
const MEMBER = 'member-1';

// An admin who switched into a family member's account: req.userId is that
// account, req.authenticatedUserId the admin, as authMiddleware sets them.
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = FAMILY;
    req.activeUserId = FAMILY;
    req.authenticatedUserId = ADMIN;
    next();
  },
  isAdmin: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../services/authService.js', () => ({
  default: {},
  logAdminAction: vi.fn(),
}));
vi.mock('../models/userRepository.js', () => ({
  default: { updateUserFullName: vi.fn() },
}));
vi.mock('../models/chatRepository.js', () => ({ default: {} }));
vi.mock('../models/externalProviderRepository.js', () => ({ default: {} }));
vi.mock('../auth.js', () => ({ auth: { api: {} } }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/adminCheck.js', () => ({
  resolveIsAdmin: vi.fn().mockResolvedValue(true),
  resolveIsAdminByUserId: vi.fn().mockResolvedValue(true),
}));

const app = express();
app.use(express.json());
app.use('/api/admin', adminRoutes);
app.use(errorHandler);

describe('PUT /api/admin/users/:userId/full-name', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renames the account and logs the signed-in admin as the actor', async () => {
    vi.mocked(userRepository.updateUserFullName).mockResolvedValue(true);

    const res = await request(app)
      .put(`/api/admin/users/${MEMBER}/full-name`)
      .send({ fullName: 'Sam Rivera' });

    expect(res.status).toBe(200);
    expect(userRepository.updateUserFullName).toHaveBeenCalledWith(
      MEMBER,
      'Sam Rivera'
    );
    expect(logAdminAction).toHaveBeenCalledWith(
      ADMIN,
      MEMBER,
      'USER_FULL_NAME_UPDATED',
      { targetUserId: MEMBER, newFullName: 'Sam Rivera' }
    );
  });

  it('answers 404 and logs nothing when no profile has that id', async () => {
    vi.mocked(userRepository.updateUserFullName).mockResolvedValue(false);

    const res = await request(app)
      .put(`/api/admin/users/${MEMBER}/full-name`)
      .send({ fullName: 'Sam Rivera' });

    expect(res.status).toBe(404);
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it('answers 400 without a name', async () => {
    const res = await request(app)
      .put(`/api/admin/users/${MEMBER}/full-name`)
      .send({});

    expect(res.status).toBe(400);
    expect(userRepository.updateUserFullName).not.toHaveBeenCalled();
  });
});
