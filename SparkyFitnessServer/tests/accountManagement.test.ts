import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import { eighteenthBirthday, isUnderEighteen } from '@workspace/shared';
import { requireFreshProof } from '../utils/accountSecurity.js';
import userRepository from '../models/userRepository.js';
import { verifyCurrentPassword } from '../services/authService.js';
import { redactForOwner, updateShare } from '../services/familyShareService.js';
import {
  findIdentityById,
  withSystemClient,
} from '../models/accountRepository.js';

vi.mock('../models/userRepository.js', () => ({
  default: { getCredentialPasswordHash: vi.fn() },
}));
vi.mock('../services/authService.js', () => ({
  verifyCurrentPassword: vi.fn(),
}));
vi.mock('../models/accountRepository.js', () => ({
  findIdentityByEmail: vi.fn(),
  findIdentityById: vi.fn(),
  withSystemClient: vi.fn(),
}));
vi.mock('../services/accountEventService.js', () => ({
  recordAccountEvent: vi.fn(),
}));

const request = (extra: Partial<Request> = {}) =>
  ({ authenticatedUserId: 'admin-1', ...extra }) as Request;

describe('eighteenthBirthday', () => {
  it('keeps the calendar day', () => {
    expect(eighteenthBirthday('2010-06-15')).toBe('2028-06-15');
  });

  it('moves 29 February to 1 March in a year without it', () => {
    expect(eighteenthBirthday('2008-02-29')).toBe('2026-03-01');
  });

  it('counts the birthday itself as adult', () => {
    expect(isUnderEighteen('2010-06-15', '2028-06-14')).toBe(true);
    expect(isUnderEighteen('2010-06-15', '2028-06-15')).toBe(false);
  });
});

describe('requireFreshProof', () => {
  beforeEach(() => vi.clearAllMocks());

  it('refuses an API key', async () => {
    await expect(
      requireFreshProof(request({ viaApiKey: true }), 'secret')
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('reports a wrong password as 403, never as signed out', async () => {
    vi.mocked(userRepository.getCredentialPasswordHash).mockResolvedValue(
      'hash' as never
    );
    vi.mocked(verifyCurrentPassword).mockRejectedValue(
      Object.assign(new Error('wrong'), { statusCode: 401 })
    );

    await expect(requireFreshProof(request(), 'bad')).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('asks an account without a password for a recent sign-in', async () => {
    vi.mocked(userRepository.getCredentialPasswordHash).mockResolvedValue(
      null as never
    );

    await expect(
      requireFreshProof(
        request({ sessionCreatedAt: new Date(Date.now() - 60 * 60 * 1000) }),
        ''
      )
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      requireFreshProof(request({ sessionCreatedAt: new Date() }), '')
    ).resolves.toBeUndefined();
  });
});

describe('sharing', () => {
  beforeEach(() => vi.clearAllMocks());

  it('hides who a waiting request reached', () => {
    expect(
      redactForOwner({ status: 'pending', family_user_id: 'someone' })
    ).toMatchObject({ family_user_id: null });
    expect(
      redactForOwner({ status: 'active', family_user_id: 'someone' })
    ).toMatchObject({ family_user_id: 'someone' });
  });

  function useShare(status: string) {
    const query = vi.fn().mockImplementation((sql: string) => ({
      rows: [
        {
          id: 'share-1',
          owner_user_id: 'owner-1',
          family_email: 'a@example.com',
          status: sql.startsWith('SELECT') ? status : 'pending',
          is_parent_link: false,
        },
      ],
    }));
    vi.mocked(withSystemClient).mockImplementation(((
      work: (client: unknown) => Promise<unknown>
    ) => work({ query })) as never);
    return query;
  }

  it('never lets the owner switch on a request nobody accepted', async () => {
    const query = useShare('pending');
    vi.mocked(findIdentityById).mockResolvedValue({
      is_restricted_child: false,
    } as never);

    await updateShare('owner-1', 'share-1', { is_active: true });

    expect(query.mock.calls[1]?.[1]?.[3]).toBeNull();
  });

  it('does not let a child change who they share with', async () => {
    useShare('active');
    vi.mocked(findIdentityById).mockResolvedValue({
      is_restricted_child: true,
    } as never);

    await expect(
      updateShare('owner-1', 'share-1', { is_active: true })
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
