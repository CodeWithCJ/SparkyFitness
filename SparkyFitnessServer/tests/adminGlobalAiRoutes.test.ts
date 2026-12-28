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
import chatRepository from '../models/chatRepository.js';

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'admin-1';
    req.activeUserId = 'admin-1';
    req.authenticatedUserId = 'admin-1';
    next();
  },
  isAdmin: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../services/authService.js', () => ({
  default: {},
  logAdminAction: vi.fn(),
}));
vi.mock('../models/userRepository.js', () => ({ default: {} }));
vi.mock('../models/chatRepository.js', () => ({
  default: {
    upsertGlobalAiServiceSetting: vi.fn(),
    getGlobalAiServiceSettingById: vi.fn(),
  },
}));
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

const SERVICE_ID = '11111111-1111-4111-8111-111111111111';

describe('Admin global AI service routes supports_audio_input (#3894)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(chatRepository.upsertGlobalAiServiceSetting).mockResolvedValue({
      id: SERVICE_ID,
      service_name: 'Voice Service',
      service_type: 'openai_compatible',
      supports_audio_input: true,
    } as never);
    vi.mocked(chatRepository.getGlobalAiServiceSettingById).mockResolvedValue({
      id: SERVICE_ID,
      service_name: 'Voice Service',
      service_type: 'openai_compatible',
      is_active: true,
      supports_audio_input: true,
    } as never);
  });

  it('POST saves supports_audio_input when true and defaults to false when omitted', async () => {
    const resTrue = await request(app)
      .post('/api/admin/ai-service-settings/global')
      .send({
        service_name: 'Voice Service',
        service_type: 'openai_compatible',
        custom_url: 'https://api.example.com/v1',
        supports_audio_input: true,
      });

    expect(resTrue.status).toBe(201);
    expect(chatRepository.upsertGlobalAiServiceSetting).toHaveBeenCalledWith(
      expect.objectContaining({ supports_audio_input: true })
    );

    vi.clearAllMocks();
    vi.mocked(chatRepository.upsertGlobalAiServiceSetting).mockResolvedValue({
      id: SERVICE_ID,
    } as never);

    const resOmitted = await request(app)
      .post('/api/admin/ai-service-settings/global')
      .send({
        service_name: 'Text Service',
        service_type: 'openai_compatible',
        custom_url: 'https://api.example.com/v1',
      });

    expect(resOmitted.status).toBe(201);
    expect(chatRepository.upsertGlobalAiServiceSetting).toHaveBeenCalledWith(
      expect.objectContaining({ supports_audio_input: false })
    );
  });

  it('PUT saves supports_audio_input=true, turns it off with false, and leaves it undefined when omitted', async () => {
    const resTrue = await request(app)
      .put(`/api/admin/ai-service-settings/global/${SERVICE_ID}`)
      .send({
        service_name: 'Voice Service',
        service_type: 'openai_compatible',
        custom_url: 'https://api.example.com/v1',
        supports_audio_input: true,
      });
    expect(resTrue.status).toBe(200);
    expect(chatRepository.upsertGlobalAiServiceSetting).toHaveBeenCalledWith(
      expect.objectContaining({ id: SERVICE_ID, supports_audio_input: true })
    );

    const resFalse = await request(app)
      .put(`/api/admin/ai-service-settings/global/${SERVICE_ID}`)
      .send({
        service_name: 'Voice Service',
        service_type: 'openai_compatible',
        custom_url: 'https://api.example.com/v1',
        supports_audio_input: false,
      });
    expect(resFalse.status).toBe(200);
    expect(chatRepository.upsertGlobalAiServiceSetting).toHaveBeenCalledWith(
      expect.objectContaining({ id: SERVICE_ID, supports_audio_input: false })
    );

    const resOmitted = await request(app)
      .put(`/api/admin/ai-service-settings/global/${SERVICE_ID}`)
      .send({
        service_name: 'Voice Service',
        service_type: 'openai_compatible',
        custom_url: 'https://api.example.com/v1',
      });
    expect(resOmitted.status).toBe(200);
    expect(chatRepository.upsertGlobalAiServiceSetting).toHaveBeenCalledWith(
      expect.objectContaining({
        id: SERVICE_ID,
        supports_audio_input: undefined,
      })
    );
  });
});
