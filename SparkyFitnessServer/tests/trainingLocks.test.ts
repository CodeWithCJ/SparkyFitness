import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { trainingLockKey, withTrainingLock } from '../utils/trainingLocks.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
}));

vi.mock('../config/logging.js', () => ({
  log: vi.fn(),
}));

describe('withTrainingLock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('holds the lock while the work runs and then releases it', async () => {
    const client = {
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(client as never);
    const run = vi.fn(async () => {
      expect(client.query).toHaveBeenCalledTimes(1);
      return 'saved';
    });

    await expect(withTrainingLock('u1', run)).resolves.toBe('saved');

    const key = trainingLockKey('u1');
    expect(client.query).toHaveBeenNthCalledWith(
      1,
      'SELECT pg_advisory_lock(hashtext($1))',
      [key]
    );
    expect(client.query).toHaveBeenNthCalledWith(
      2,
      'SELECT pg_advisory_unlock(hashtext($1))',
      [key]
    );
    expect(client.release).toHaveBeenCalledWith();
  });

  it('releases the lock when the work fails', async () => {
    const client = {
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(client as never);

    await expect(
      withTrainingLock('u1', async () => {
        throw new Error('refused');
      })
    ).rejects.toThrow('refused');

    expect(client.query).toHaveBeenCalledTimes(2);
    expect(client.release).toHaveBeenCalledWith();
  });

  it('destroys the connection when the lock cannot be released', async () => {
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(new Error('gone')),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(client as never);

    await expect(withTrainingLock('u1', async () => 1)).resolves.toBe(1);

    expect(client.release).toHaveBeenCalledWith(true);
  });
});
