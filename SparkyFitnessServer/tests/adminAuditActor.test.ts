import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
// @ts-expect-error TS(7016): supertest does not publish declarations in this workspace
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import adminRoutes from '../routes/adminRoutes.js';
import adminAuthRoutes from '../routes/adminAuthRoutes.js';
import errorHandler from '../middleware/errorHandler.js';
import authService, { logAdminAction } from '../services/authService.js';
import userRepository from '../models/userRepository.js';
import chatRepository from '../models/chatRepository.js';

const ADMIN_ID = 'admin-1';
const ACTIVE_FAMILY_ID = 'family-1';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const SERVICE_ID = '11111111-1111-4111-8111-111111111111';

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = ACTIVE_FAMILY_ID;
    req.activeUserId = ACTIVE_FAMILY_ID;
    req.authenticatedUserId = ADMIN_ID;
    next();
  },
  isAdmin: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../services/authService.js', () => {
  const logAdminAction = vi.fn();
  return {
    default: { logAdminAction, resetUserMfa: vi.fn() },
    logAdminAction,
  };
});
vi.mock('../models/userRepository.js', () => ({
  default: {
    findUserById: vi.fn(),
    updateUserStatus: vi.fn(),
    updateUserRole: vi.fn(),
    deleteUser: vi.fn(),
  },
}));
vi.mock('../models/chatRepository.js', () => ({
  default: {
    upsertGlobalAiServiceSetting: vi.fn(),
    getGlobalAiServiceSettingById: vi.fn(),
    deleteGlobalAiServiceSetting: vi.fn(),
  },
}));
vi.mock('../models/globalSettingsRepository.js', () => ({
  default: { setMfaMandatorySetting: vi.fn() },
  // Already on, so turning it on again is never refused here.
  getMfaMandatorySetting: vi.fn().mockResolvedValue(true),
  isMfaMandatory: vi.fn().mockResolvedValue(false),
}));
vi.mock('../models/externalProviderRepository.js', () => ({ default: {} }));
vi.mock('../auth.js', () => ({
  auth: { api: { requestPasswordReset: vi.fn() } },
}));
vi.mock('../middleware/demoGuardMiddleware.js', () => ({
  sampleDataGuard: (_req: Request, _res: Response, next: NextFunction) =>
    next(),
}));
vi.mock('../services/demoSeedService.js', () => ({
  seedSampleDataForUser: vi.fn(),
  removeSampleDataForUser: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
// The password re-check has its own tests; here it passes.
vi.mock('../utils/accountSecurity.js', () => ({
  requireFreshProof: vi.fn(),
}));
vi.mock('../models/accountRepository.js', () => ({
  findIdentityById: vi.fn(),
}));
vi.mock('../services/accountInviteService.js', () => ({
  createInvite: vi.fn(),
  listOpenInvites: vi.fn(),
  revokeInvite: vi.fn(),
}));
vi.mock('../services/emailService.js', () => ({
  isSmtpConfigured: vi.fn().mockReturnValue(true),
}));
vi.mock('../utils/adminCheck.js', () => ({
  resolveIsAdmin: vi.fn().mockResolvedValue(true),
  resolveIsAdminByUserId: vi.fn().mockResolvedValue(true),
}));

const app = express();
app.use(express.json());
app.use('/admin/auth', adminAuthRoutes);
app.use('/admin', adminRoutes);
app.use(errorHandler);

const aiServiceBody = {
  service_name: 'Text Service',
  service_type: 'openai_compatible',
  custom_url: 'https://api.example.com/v1',
};

describe('admin audit log records the signed-in admin while a family account is active (#4131)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(userRepository.findUserById).mockResolvedValue({
      id: TARGET_ID,
      email: 'member@example.com',
    } as never);
    vi.mocked(userRepository.updateUserStatus).mockResolvedValue(true as never);
    vi.mocked(userRepository.updateUserRole).mockResolvedValue(true as never);
    vi.mocked(userRepository.deleteUser).mockResolvedValue(true as never);
    vi.mocked(chatRepository.upsertGlobalAiServiceSetting).mockResolvedValue({
      id: SERVICE_ID,
    } as never);
    vi.mocked(chatRepository.getGlobalAiServiceSettingById).mockResolvedValue({
      id: SERVICE_ID,
      service_name: 'Text Service',
      service_type: 'openai_compatible',
      is_active: true,
    } as never);
    vi.mocked(chatRepository.deleteGlobalAiServiceSetting).mockResolvedValue(
      true as never
    );
  });

  it.each([
    {
      action: 'USER_STATUS_UPDATED',
      send: () =>
        request(app)
          .put(`/admin/users/${TARGET_ID}/status`)
          .send({ isActive: false }),
      target: TARGET_ID,
    },
    {
      action: 'USER_ROLE_UPDATED',
      send: () =>
        request(app)
          .put(`/admin/users/${TARGET_ID}/role`)
          .send({ role: 'admin' }),
      target: TARGET_ID,
    },
    {
      action: 'USER_DELETED',
      send: () => request(app).delete(`/admin/users/${TARGET_ID}`),
      target: null,
    },
    {
      action: 'USER_PASSWORD_RESET_INITIATED',
      send: () => request(app).post(`/admin/users/${TARGET_ID}/reset-password`),
      target: TARGET_ID,
    },
    {
      action: 'USER_SAMPLE_DATA_SEEDED',
      send: () =>
        request(app).post(`/admin/users/${TARGET_ID}/seed-sample-data`),
      target: TARGET_ID,
    },
    {
      action: 'USER_SAMPLE_DATA_REMOVED',
      send: () => request(app).delete(`/admin/users/${TARGET_ID}/sample-data`),
      target: TARGET_ID,
    },
    {
      action: 'GLOBAL_AI_SETTING_CREATED',
      send: () =>
        request(app)
          .post('/admin/ai-service-settings/global')
          .send(aiServiceBody),
      target: null,
    },
    {
      action: 'GLOBAL_AI_SETTING_UPDATED',
      send: () =>
        request(app)
          .put(`/admin/ai-service-settings/global/${SERVICE_ID}`)
          .send(aiServiceBody),
      target: null,
    },
    {
      action: 'GLOBAL_AI_SETTING_DELETED',
      send: () =>
        request(app).delete(`/admin/ai-service-settings/global/${SERVICE_ID}`),
      target: null,
    },
    {
      action: 'GLOBAL_MFA_SETTING_UPDATED',
      send: () =>
        request(app)
          .put('/admin/auth/settings/mfa-mandatory')
          .send({ isMfaMandatory: true }),
      target: null,
    },
  ])('$action names the admin', async ({ action, send, target }) => {
    const res = await send();

    expect(res.status).toBeLessThan(300);
    expect(logAdminAction).toHaveBeenCalledWith(
      ADMIN_ID,
      target,
      action,
      expect.any(Object)
    );
  });

  it('refuses a string where the MFA requirement switch needs a boolean', async () => {
    const res = await request(app)
      .put('/admin/auth/settings/mfa-mandatory')
      .send({ isMfaMandatory: 'true' });

    expect(res.status).toBe(400);
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it.each(['/admin', '/admin/auth'])(
    'MFA reset under %s passes the admin to resetUserMfa',
    async (base) => {
      const res = await request(app).post(
        `${base}/users/${TARGET_ID}/mfa/reset`
      );

      expect(res.status).toBe(200);
      expect(authService.resetUserMfa).toHaveBeenCalledWith(
        ADMIN_ID,
        TARGET_ID
      );
    }
  );
});
