import { describe, it, expect, beforeEach } from 'vitest';
// @ts-expect-error TS7016
import request from 'supertest';
import {
  authHandler,
  createTestApp,
  getGlobalSettings,
} from './helpers/createTestApp.js';

const app = createTestApp();

describe.each([
  ['sign-in/email', 'enable_email_password_login', 'EMAIL_PASSWORD_DISABLED'],
  [
    'sign-in/magic-link',
    'enable_magic_link_login',
    'MAGIC_LINK_LOGIN_DISABLED',
  ],
  [
    'passkey/verify-authentication',
    'enable_passkey_login',
    'PASSKEY_LOGIN_DISABLED',
  ],
])('login guard for %s', (route, setting, code) => {
  const path = '/api/auth/' + route;
  beforeEach(() => {
    authHandler.mockClear();
    getGlobalSettings.mockClear();
  });

  it('rejects a disabled method before forwarding to Better Auth', async () => {
    getGlobalSettings.mockResolvedValue({ [setting]: false });
    const response = await request(app).post(path).send({}).expect(400);
    expect(response.body.code).toBe(code);
    expect(authHandler).not.toHaveBeenCalled();
  });

  it('forwards an enabled method exactly once', async () => {
    getGlobalSettings.mockResolvedValue({ [setting]: true });
    await request(app).post(path).send({}).expect(204);
    expect(getGlobalSettings).toHaveBeenCalledTimes(1);
    expect(authHandler).toHaveBeenCalledTimes(1);
    expect(new URL(authHandler.mock.calls[0][0].url).pathname).toBe(path);
  });
});
