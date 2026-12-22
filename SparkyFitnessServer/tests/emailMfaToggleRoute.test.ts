import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import authService from '../services/authService.js';
import errorHandler from '../middleware/errorHandler.js';
import userProfileRoutes from '../routes/auth/userProfileRoutes.js';

vi.mock('../services/authService.js', () => ({
  default: {
    getUser: vi.fn(),
    updateUserMfaSettings: vi.fn(),
    verifyCurrentPassword: vi.fn(),
  },
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.authenticatedUserId = 'test-user-id';
    req.viaApiKey = req.headers['x-api-key'] !== undefined;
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

const getUser = vi.mocked(authService.getUser);
const updateMfa = vi.mocked(authService.updateUserMfaSettings);
const verifyPassword = vi.mocked(authService.verifyCurrentPassword);

describe('POST /api/identity/mfa/email-toggle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({
      mfa_totp_enabled: false,
      two_factor_enabled: false,
    } as never);
    updateMfa.mockResolvedValue(undefined as never);
    // Email codes need the server's email settings.
    vi.stubEnv('SPARKY_FITNESS_EMAIL_HOST', 'smtp.example.test');
    vi.stubEnv('SPARKY_FITNESS_EMAIL_USER', 'sparky');
    vi.stubEnv('SPARKY_FITNESS_EMAIL_PASS', 'secret');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('refuses email codes when the email password is missing (the server could not log in to send)', async () => {
    vi.stubEnv('SPARKY_FITNESS_EMAIL_PASS', '');

    const res = await request(app)
      .post('/api/identity/mfa/email-toggle')
      .send({ enabled: true });

    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('EMAIL_MFA_UNAVAILABLE');
    expect(updateMfa).not.toHaveBeenCalled();
  });

  it('refuses to enable email MFA while the server cannot send email', async () => {
    vi.stubEnv('SPARKY_FITNESS_EMAIL_HOST', '');

    const res = await request(app)
      .post('/api/identity/mfa/email-toggle')
      .send({ enabled: true });

    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('EMAIL_MFA_UNAVAILABLE');
    expect(updateMfa).not.toHaveBeenCalled();
  });

  it('enables email MFA without asking for the password', async () => {
    const res = await request(app)
      .post('/api/identity/mfa/email-toggle')
      .send({ enabled: true });

    expect(res.statusCode).toBe(200);
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(updateMfa).toHaveBeenCalledWith(
      'test-user-id',
      undefined,
      undefined,
      true,
      undefined,
      undefined
    );
  });

  it('refuses an API key, which must not change sign-in security', async () => {
    const res = await request(app)
      .post('/api/identity/mfa/email-toggle')
      .set('x-api-key', 'some-key')
      .send({ enabled: true });

    expect(res.statusCode).toBe(403);
    expect(updateMfa).not.toHaveBeenCalled();
  });

  it('leaves the authenticator flag alone, since it is set when setup starts', async () => {
    getUser.mockResolvedValue({
      mfa_totp_enabled: true,
      two_factor_enabled: false,
    } as never);
    verifyPassword.mockResolvedValue(undefined);

    const res = await request(app)
      .post('/api/identity/mfa/email-toggle')
      .send({ enabled: false, currentPassword: 'pw' });

    expect(res.statusCode).toBe(200);
    expect(updateMfa.mock.calls[0]?.[2]).toBeUndefined();
    expect(res.body.twoFactorEnabled).toBe(false);
  });

  it('checks the current password before disabling', async () => {
    verifyPassword.mockResolvedValue(undefined);

    const res = await request(app)
      .post('/api/identity/mfa/email-toggle')
      .send({ enabled: false, currentPassword: 'pw' });

    expect(res.statusCode).toBe(200);
    expect(verifyPassword).toHaveBeenCalledWith('test-user-id', 'pw');
    expect(updateMfa).toHaveBeenCalled();
  });

  it('refuses to disable with a wrong or missing password', async () => {
    verifyPassword.mockRejectedValue(
      Object.assign(new Error('Current password is incorrect.'), {
        statusCode: 401,
      })
    );

    const res = await request(app)
      .post('/api/identity/mfa/email-toggle')
      .send({ enabled: false });

    expect(res.statusCode).toBe(401);
    expect(updateMfa).not.toHaveBeenCalled();
  });

  it('returns 400 when enabled is not a boolean', async () => {
    const res = await request(app)
      .post('/api/identity/mfa/email-toggle')
      .send({ enabled: 'false' });

    expect(res.statusCode).toBe(400);
    expect(updateMfa).not.toHaveBeenCalled();
  });

  it('returns 400 when the request has no JSON body', async () => {
    const res = await request(app)
      .post('/api/identity/mfa/email-toggle')
      .set('Content-Type', 'text/plain')
      .send('enabled=false');

    expect(res.statusCode).toBe(400);
    expect(updateMfa).not.toHaveBeenCalled();
  });
});
