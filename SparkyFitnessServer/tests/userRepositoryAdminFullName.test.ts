import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import userRepository from '../models/userRepository.js';
import { getClient, getSystemClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

// An admin renames another account, whose profiles row only that account may
// change under RLS; tests/adminUserFullName.integration.test.ts checks the
// policy itself against a real database.
describe('userRepository.updateUserFullName (admin rename)', () => {
  const client = { query: vi.fn(), release: vi.fn() };

  beforeEach(() => {
    vi.mocked(getSystemClient).mockResolvedValue(
      client as unknown as Awaited<ReturnType<typeof getSystemClient>>
    );
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("updates the other account's profile with the system client", async () => {
    client.query.mockResolvedValue({ rowCount: 1, rows: [{ id: 'member' }] });

    await expect(
      userRepository.updateUserFullName('member', 'Sam Rivera')
    ).resolves.toBe(true);

    expect(getSystemClient).toHaveBeenCalledTimes(1);
    expect(getClient).not.toHaveBeenCalled();
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE profiles SET full_name'),
      ['Sam Rivera', 'member']
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('answers false when no profile has that id', async () => {
    client.query.mockResolvedValue({ rowCount: 0, rows: [] });

    await expect(
      userRepository.updateUserFullName('missing', 'Nobody')
    ).resolves.toBe(false);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('releases the client when the update fails', async () => {
    client.query.mockRejectedValue(new Error('connection lost'));

    await expect(
      userRepository.updateUserFullName('member', 'Sam Rivera')
    ).rejects.toThrow('connection lost');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
