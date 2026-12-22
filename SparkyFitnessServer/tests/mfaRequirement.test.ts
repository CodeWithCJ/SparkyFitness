import { vi, beforeEach, describe, expect, it } from 'vitest';

const { mockIsMfaMandatory, mockGetMfaMandatorySetting, mockPasswordHash } =
  vi.hoisted(() => ({
    mockIsMfaMandatory: vi.fn(),
    mockGetMfaMandatorySetting: vi.fn(),
    mockPasswordHash: vi.fn(),
  }));

vi.mock('../models/globalSettingsRepository.js', () => ({
  isMfaMandatory: mockIsMfaMandatory,
  getMfaMandatorySetting: mockGetMfaMandatorySetting,
}));
vi.mock('../models/userRepository.js', () => ({
  default: { getCredentialPasswordHash: mockPasswordHash },
}));

import {
  clearMfaPasswordCache,
  getMfaState,
  mustEnrollMfaFirst,
  refusesTurningOnMfaRequirement,
} from '../utils/mfaRequirement.js';

const withPassword = { id: 'u1', email: 'u1@example.com' };

describe('Enforce MFA requirement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    clearMfaPasswordCache();
    mockIsMfaMandatory.mockResolvedValue(true);
    mockGetMfaMandatorySetting.mockResolvedValue(false);
    mockPasswordHash.mockResolvedValue('$2a$hash');
  });

  it('requires nothing while the switch is off', async () => {
    mockIsMfaMandatory.mockResolvedValue(false);
    const state = await getMfaState(withPassword);
    expect(state.required).toBe(false);
    expect(mustEnrollMfaFirst(state, 'GET', '/api/foods')).toBe(false);
    expect(mockPasswordHash).not.toHaveBeenCalled();
  });

  it('refuses app routes for a password user without a second factor', async () => {
    const state = await getMfaState(withPassword);
    expect(state).toEqual({ required: true, enrolled: false });
    expect(mustEnrollMfaFirst(state, 'GET', '/api/foods?q=1')).toBe(true);
    expect(mustEnrollMfaFirst(state, 'POST', '/mcp')).toBe(true);
  });

  it('keeps the setup routes open before enrolment', async () => {
    const state = await getMfaState(withPassword);
    expect(mustEnrollMfaFirst(state, 'GET', '/api/identity/user')).toBe(false);
    expect(mustEnrollMfaFirst(state, 'GET', '/api/identity/mfa-status/')).toBe(
      false
    );
    expect(
      mustEnrollMfaFirst(state, 'POST', '/api/identity/mfa/email-toggle')
    ).toBe(false);
    // Only the listed method: writing the profile is still refused.
    expect(mustEnrollMfaFirst(state, 'PUT', '/api/identity/user')).toBe(true);
  });

  it('counts TOTP or email codes, in either field spelling', async () => {
    expect(
      (await getMfaState({ ...withPassword, twoFactorEnabled: true })).enrolled
    ).toBe(true);
    // MCP OAuth hands over database rows.
    expect(
      (await getMfaState({ ...withPassword, two_factor_enabled: true }))
        .enrolled
    ).toBe(true);
  });

  it('counts an account without a password (passkey or SSO only)', async () => {
    mockPasswordHash.mockResolvedValue(null);
    const state = await getMfaState({ id: 'sso-user' });
    expect(state).toEqual({ required: true, enrolled: true });
  });

  it('remembers the password answer briefly', async () => {
    await getMfaState(withPassword);
    await getMfaState(withPassword);
    expect(mockPasswordHash).toHaveBeenCalledTimes(1);
  });

  it('lets an impersonation session through only for an admin with a second factor', async () => {
    const admin = { id: 'admin-id', twoFactorEnabled: true };
    expect(await getMfaState(withPassword, admin)).toEqual({
      required: true,
      enrolled: true,
    });
    // A password-only admin is held to the requirement, whoever they view.
    const passwordOnlyAdmin = { id: 'admin-2', twoFactorEnabled: false };
    expect(
      await getMfaState(
        { ...withPassword, twoFactorEnabled: true },
        passwordOnlyAdmin
      )
    ).toEqual({ required: true, enrolled: false });
  });

  it('judges a session started on the demo account by the person who started it', async () => {
    vi.stubEnv('SPARKY_FITNESS_DEMO_MODE', 'true');
    const demo = { id: 'demo', email: 'demo@sparkyfitness.com' };
    expect(
      await getMfaState(demo, { id: 'admin-3', twoFactorEnabled: false })
    ).toEqual({ required: true, enrolled: false });
  });

  it('exempts the demo account', async () => {
    vi.stubEnv('SPARKY_FITNESS_DEMO_MODE', 'true');
    expect(
      (await getMfaState({ id: 'demo', email: 'demo@sparkyfitness.com' }))
        .required
    ).toBe(false);
  });

  describe('turning the switch on', () => {
    it('is refused for an admin without a second factor', async () => {
      expect(await refusesTurningOnMfaRequirement(withPassword, true)).toBe(
        true
      );
    });

    it('is allowed for an admin with a second factor', async () => {
      expect(
        await refusesTurningOnMfaRequirement(
          { ...withPassword, twoFactorEnabled: true },
          true
        )
      ).toBe(false);
    });

    it('never refuses a save with the switch already on, or turning it off', async () => {
      mockGetMfaMandatorySetting.mockResolvedValue(true);
      expect(await refusesTurningOnMfaRequirement(withPassword, true)).toBe(
        false
      );
      mockGetMfaMandatorySetting.mockResolvedValue(false);
      expect(await refusesTurningOnMfaRequirement(withPassword, false)).toBe(
        false
      );
      expect(
        await refusesTurningOnMfaRequirement(withPassword, undefined)
      ).toBe(false);
    });
  });
});
