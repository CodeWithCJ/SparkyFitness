import { describe, expect, it } from 'vitest';
import { withNewSessionToken } from '../utils/totpSetupSessionToken.js';

const answer = { token: 'old-token', user: { id: 'u1' } };

describe('withNewSessionToken', () => {
  it('puts the new session token in the answer, keeping the rest', () => {
    expect(withNewSessionToken(answer, 'new-token')).toEqual({
      token: 'new-token',
      user: { id: 'u1' },
    });
  });

  it('changes nothing when no new session was made', () => {
    expect(withNewSessionToken(answer, undefined)).toBeNull();
    expect(withNewSessionToken(answer, null)).toBeNull();
    expect(withNewSessionToken(answer, '')).toBeNull();
  });

  it('changes nothing when the answer already has the new token', () => {
    expect(withNewSessionToken(answer, 'old-token')).toBeNull();
  });

  it('leaves errors and answers with no token alone', () => {
    expect(withNewSessionToken(new Error('nope'), 'new-token')).toBeNull();
    expect(withNewSessionToken({ status: true }, 'new-token')).toBeNull();
    expect(withNewSessionToken(null, 'new-token')).toBeNull();
    expect(withNewSessionToken('text', 'new-token')).toBeNull();
  });
});
