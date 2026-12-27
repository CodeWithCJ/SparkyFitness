import { vi, beforeEach, describe, expect, it } from 'vitest';
import {
  adminAuthRouteNeedsMfaEnrolment,
  isBetterAuthAdminRoute,
} from '../middleware/adminAuthMfaGate.js';
import userRepository from '../models/userRepository.js';
import { getMfaState } from '../utils/mfaRequirement.js';

vi.mock('../models/userRepository.js', () => ({
  default: { findAuthIdentityById: vi.fn() },
}));
vi.mock('../utils/mfaRequirement.js', () => ({ getMfaState: vi.fn() }));

const mockState = vi.mocked(getMfaState);
const findIdentity = vi.mocked(userRepository.findAuthIdentityById);
const user = { id: 'admin-1' };

beforeEach(() => vi.clearAllMocks());

describe('isBetterAuthAdminRoute', () => {
  it('matches only the admin plugin routes', () => {
    expect(isBetterAuthAdminRoute('/api/auth/admin/impersonate-user')).toBe(
      true
    );
    expect(isBetterAuthAdminRoute('/api/auth/admin')).toBe(true);
    expect(isBetterAuthAdminRoute('/api/auth/two-factor/verify-totp')).toBe(
      false
    );
    expect(isBetterAuthAdminRoute('/api/auth/administrator')).toBe(false);
  });

  it('sees through dot segments, repeated slashes and escapes', () => {
    expect(isBetterAuthAdminRoute('/api/auth/x/../admin/list-users')).toBe(
      true
    );
    expect(isBetterAuthAdminRoute('/api/auth//admin/list-users')).toBe(true);
    expect(isBetterAuthAdminRoute('/api/auth/%61dmin/list-users')).toBe(true);
    expect(isBetterAuthAdminRoute('/api/auth/%2e%2e/auth/admin/ban-user')).toBe(
      true
    );
    expect(isBetterAuthAdminRoute('/api/auth/ADMIN/list-users')).toBe(true);
    expect(isBetterAuthAdminRoute('/api/auth/%zz/admin')).toBe(true);
  });
});

describe('adminAuthRouteNeedsMfaEnrolment', () => {
  it('lets Better Auth refuse a request with no signed-in person', async () => {
    expect(await adminAuthRouteNeedsMfaEnrolment(null)).toBe(false);
    expect(mockState).not.toHaveBeenCalled();
  });

  it('asks for enrolment when the requirement applies and the admin has none', async () => {
    mockState.mockResolvedValue({ required: true, enrolled: false });
    expect(await adminAuthRouteNeedsMfaEnrolment({ user })).toBe(true);
    expect(mockState).toHaveBeenCalledWith(user, undefined);
  });

  it('lets an enrolled admin, or a server without the requirement, through', async () => {
    mockState.mockResolvedValue({ required: true, enrolled: true });
    expect(await adminAuthRouteNeedsMfaEnrolment({ user })).toBe(false);
    mockState.mockResolvedValue({ required: false, enrolled: true });
    expect(await adminAuthRouteNeedsMfaEnrolment({ user })).toBe(false);
  });

  it('judges an impersonation session by the admin who started it', async () => {
    const admin = { id: 'admin-2', two_factor_enabled: true };
    findIdentity.mockResolvedValue(admin);
    mockState.mockResolvedValue({ required: true, enrolled: true });
    expect(
      await adminAuthRouteNeedsMfaEnrolment({
        user: { id: 'target' },
        session: { impersonatedBy: 'admin-2' },
      })
    ).toBe(false);
    expect(mockState).toHaveBeenCalledWith({ id: 'target' }, admin);
  });

  it('refuses an impersonation session whose admin is gone', async () => {
    findIdentity.mockResolvedValue(null);
    expect(
      await adminAuthRouteNeedsMfaEnrolment({
        user: { id: 'target' },
        session: { impersonatedBy: 'admin-2' },
      })
    ).toBe(true);
    expect(mockState).not.toHaveBeenCalled();
  });
});
