import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import {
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

  it('canonicalizes leading-zero integer preset IDs onto one key', () => {
    expect(workoutPresetLockKey(7)).toBe('workout_preset:7');
    expect(workoutPresetLockKey('07')).toBe('workout_preset:7');
    expect(workoutPresetLockKey('0007')).toBe('workout_preset:7');
    expect(workoutPresetLockKey('abc')).toBe('workout_preset:abc');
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
    let held = false;

    const result = await withWorkoutPresetSessionLocks(
      'user-1',
      ['07', 11, 7],
      async (locksHeld) => {
        held = locksHeld;
        return 'ok';
      }
    );

    expect(result).toBe('ok');
    expect(held).toBe(true);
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
    expect(client.release).toHaveBeenCalledWith(undefined);
  });

  it('runs directly without a client when there are no preset IDs', async () => {
    const held = await withWorkoutPresetSessionLocks(
      'user-1',
      [null, undefined, ''],
      async (locksHeld) => locksHeld
    );

    expect(held).toBe(false);
    expect(getClient).not.toHaveBeenCalled();
  });
});
