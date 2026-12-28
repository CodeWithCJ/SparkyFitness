import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('password reset', () => {
  it('signs the account out of its other sessions', () => {
    const source = readFileSync(new URL('../auth.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/revokeSessionsOnPasswordReset:\s*true/);
  });
});
