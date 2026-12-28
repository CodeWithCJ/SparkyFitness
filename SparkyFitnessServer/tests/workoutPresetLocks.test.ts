import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import {
  acquireWorkoutPresetTransactionLock,
  getWorkoutPresetLockKeys,
  withWorkoutPresetSessionLocks,
  workoutPresetLockKey,
} from '../utils/workoutPresetLocks.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
}));

vi.mock('../config/logging.js', () => ({
  log: vi.fn(),
}));

describe('workout preset lock keys', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('canonicalizes leading-zero and signed integer preset IDs onto one key', () => {
    expect(workoutPresetLockKey(7)).toBe('workout_preset:7');
    expect(workoutPresetLockKey('07')).toBe('workout_preset:7');
    expect(workoutPresetLockKey('0007')).toBe('workout_preset:7');
    expect(workoutPresetLockKey('+7')).toBe('workout_preset:7');
    expect(workoutPresetLockKey(' +007 ')).toBe('workout_preset:7');
    expect(workoutPresetLockKey('-007')).toBe('workout_preset:-7');
    expect(workoutPresetLockKey('abc')).toBe('workout_preset:abc');
  });

  it('bounds the preset transaction lock wait and restores the timeout', async () => {
    const client = {
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    };

    await acquireWorkoutPresetTransactionLock(client as never, '07');

    expect(client.query).toHaveBeenNthCalledWith(
      1,
      "SET LOCAL lock_timeout = '2s'"
    );
    expect(client.query).toHaveBeenNthCalledWith(
      2,
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      ['workout_preset:7']
    );
    expect(client.query).toHaveBeenNthCalledWith(
      3,
      'SET LOCAL lock_timeout = 0'
    );
  });

  it('maps a preset lock timeout to a retryable 409', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.startsWith('SELECT pg_advisory_xact_lock')) {
          throw Object.assign(
            new Error('canceling statement due to lock timeout'),
            {
              code: '55P03',
            }
          );
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    await expect(
      acquireWorkoutPresetTransactionLock(client as never, 7)
    ).rejects.toMatchObject({ status: 409, code: 'WORKOUT_PRESET_BUSY' });
    expect(client.query).toHaveBeenCalledTimes(2);
  });

  it('deduplicates and sorts preset lock keys', () => {
    expect(
      getWorkoutPresetLockKeys([11, '07', 7, null, undefined, 11, ''])
    ).toEqual(['workout_preset:11', 'workout_preset:7']);
  });

  it('holds canonical session locks around run and releases them in reverse', async () => {
    const client = {
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(client as never);
    let heldClient: unknown = null;
    let heldKeys: readonly string[] = [];

    const result = await withWorkoutPresetSessionLocks(
      'user-1',
      ['07', 11, 7],
      async ({ client: lockClient, heldLockKeys }) => {
        heldClient = lockClient;
        heldKeys = heldLockKeys;
        return 'ok';
      }
    );

    expect(result).toBe('ok');
    expect(heldClient).toBe(client);
    expect(heldKeys).toEqual(['workout_preset:11', 'workout_preset:7']);
    expect(client.query).toHaveBeenNthCalledWith(
      1,
      'SELECT pg_advisory_lock(hashtext($1))',
      ['workout_preset:11']
    );
    expect(client.query).toHaveBeenNthCalledWith(
      2,
      'SELECT pg_advisory_lock(hashtext($1))',
      ['workout_preset:7']
    );
    expect(client.query).toHaveBeenNthCalledWith(
      3,
      'SELECT pg_advisory_unlock(hashtext($1))',
      ['workout_preset:7']
    );
    expect(client.query).toHaveBeenNthCalledWith(
      4,
      'SELECT pg_advisory_unlock(hashtext($1))',
      ['workout_preset:11']
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('runs directly without a client when there are no preset IDs', async () => {
    const context = await withWorkoutPresetSessionLocks(
      'user-1',
      [null, undefined, ''],
      async (lockContext) => lockContext
    );

    expect(context).toEqual({ client: null, heldLockKeys: [] });
    expect(getClient).not.toHaveBeenCalled();
  });

  it('rejects a second concurrent lock-holding plan write from the same user', async () => {
    const client = {
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(client as never);
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const first = withWorkoutPresetSessionLocks('user-1', ['+7'], async () => {
      await gate;
      return 'first';
    });

    await expect(
      withWorkoutPresetSessionLocks('user-1', [7], async () => 'second')
    ).rejects.toMatchObject({ status: 429 });

    finish();
    await expect(first).resolves.toBe('first');
    expect(getClient).toHaveBeenCalledTimes(1);
  });

  it('gates keyless plan writes through the same concurrency slot', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const first = withWorkoutPresetSessionLocks('user-2', [], async () => {
      await gate;
      return 'first';
    });

    await expect(
      withWorkoutPresetSessionLocks('user-2', [], async () => 'second')
    ).rejects.toMatchObject({ status: 429 });

    finish();
    await expect(first).resolves.toBe('first');
    expect(getClient).not.toHaveBeenCalled();
  });
});
