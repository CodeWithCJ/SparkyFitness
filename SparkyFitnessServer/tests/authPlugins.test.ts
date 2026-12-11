import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

// Other auth tests replace Better Auth with a reduced config, so this one loads
// the real plugin list.
describe('auth plugins', () => {
  it('serves magic link sign-in but no email OTP routes', async () => {
    vi.stubEnv('SPARKY_FITNESS_FRONTEND_URL', 'http://localhost:3000');
    const { auth } = await import('../auth.js');
    expect(auth.api).toHaveProperty('signInMagicLink');
    // The email OTP routes had no admin switch, so the plugin must not come back unnoticed.
    expect(
      Object.keys(auth.api).filter((name) =>
        /EmailOTP|VerificationOTP/.test(name)
      )
    ).toEqual([]);
    vi.unstubAllEnvs();
  });

  it('disables self-service SSO provider registration and management', async () => {
    vi.stubEnv('SPARKY_FITNESS_FRONTEND_URL', 'http://localhost:3000');
    const { auth } = await import('../auth.js');
    expect(auth.options.disabledPaths).toEqual(
      expect.arrayContaining([
        '/sso/callback',
        '/sso/register',
        '/sso/update-provider',
        '/sso/delete-provider',
        '/sso/get-provider',
        '/sso/providers',
        '/sso/request-domain-verification',
        '/sso/verify-domain',
      ])
    );
    const ssoPlugin = auth.options.plugins?.find((p) => p.id === 'sso') as
      { options?: { providersLimit?: number } } | undefined;
    expect(ssoPlugin?.options?.providersLimit).toBe(0);
    vi.unstubAllEnvs();
  });
});
