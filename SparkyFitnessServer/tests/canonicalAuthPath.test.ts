import { describe, expect, it } from 'vitest';
import { canonicalAuthPath } from '../utils/canonicalAuthPath.js';
import { isDemoRestrictedAuthPath } from '../middleware/demoGuardMiddleware.js';

describe('canonicalAuthPath', () => {
  it('resolves dot segments, slashes, escapes and case', () => {
    expect(canonicalAuthPath('/api/auth/x/../change-password')).toBe(
      '/api/auth/change-password'
    );
    expect(canonicalAuthPath('/api/auth//Change-Password/')).toBe(
      '/api/auth/change-password'
    );
    expect(canonicalAuthPath('/api/auth/%63hange-password')).toBe(
      '/api/auth/change-password'
    );
  });

  it('returns null for a path that cannot be read', () => {
    expect(canonicalAuthPath('/api/auth/%zz')).toBeNull();
  });

  it('lets the demo guard see a dot-segment route for what it is', () => {
    const path = canonicalAuthPath('/api/auth/x/../change-password');
    expect(path && isDemoRestrictedAuthPath(path)).toBe(true);
  });
});
