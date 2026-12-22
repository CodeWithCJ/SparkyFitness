import { vi, beforeEach, describe, expect, it } from 'vitest';
import {
  confirmTwoFactorFlag,
  withNewSessionToken,
} from '../utils/totpSetupSessionToken.js';
import userRepository from '../models/userRepository.js';

vi.mock('../models/userRepository.js', () => ({
  default: { markTwoFactorEnabled: vi.fn() },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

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

describe('confirmTwoFactorFlag', () => {
  const mark = vi.mocked(userRepository.markTwoFactorEnabled);
  beforeEach(() => vi.clearAllMocks());

  it('turns the flag on after a correct code', async () => {
    await confirmTwoFactorFlag('u1', answer);
    expect(mark).toHaveBeenCalledWith('u1');
  });

  it('does nothing for an error answer or when no session was made', async () => {
    await confirmTwoFactorFlag('u1', new Error('nope'));
    await confirmTwoFactorFlag(undefined, answer);
    expect(mark).not.toHaveBeenCalled();
  });

  it('never throws', async () => {
    mark.mockRejectedValue(new Error('db down'));
    await expect(confirmTwoFactorFlag('u1', answer)).resolves.toBeUndefined();
  });
});
