import { describe, expect, it, vi } from 'vitest';
import { createImportSlotLimiter } from '../utils/importSlotLimiter.js';

describe('createImportSlotLimiter', () => {
  it('queues other users in FIFO order when all global slots are busy', async () => {
    const limiter = createImportSlotLimiter({
      maxGlobal: 2,
      maxPerUser: 1,
      maxQueued: 10,
      maxWaitMs: 1000,
      busyMessage: 'busy',
    });
    const started: string[] = [];
    const blockers = new Map<string, () => void>();
    const work = (user: string) => async () => {
      started.push(user);
      await new Promise<void>((resolve) => {
        blockers.set(user, resolve);
      });
    };

    const first = limiter.run('a', work('a'));
    const second = limiter.run('b', work('b'));
    await vi.waitFor(() => expect(started).toEqual(['a', 'b']));

    const third = limiter.run('c', work('c'));
    const fourth = limiter.run('d', work('d'));
    expect(started).toEqual(['a', 'b']);

    blockers.get('a')?.();
    await first;
    await vi.waitFor(() => expect(started).toEqual(['a', 'b', 'c']));

    blockers.get('b')?.();
    await second;
    await vi.waitFor(() => expect(started).toEqual(['a', 'b', 'c', 'd']));

    blockers.get('c')?.();
    blockers.get('d')?.();
    await Promise.all([third, fourth]);
  });

  it('rejects a second import from the same user immediately', async () => {
    const limiter = createImportSlotLimiter({
      maxGlobal: 2,
      maxPerUser: 1,
      busyMessage: 'busy',
    });
    let release!: () => void;
    const first = limiter.run('same-user', async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });

    await expect(
      limiter.run('same-user', async () => undefined)
    ).rejects.toMatchObject({ status: 429 });

    release();
    await first;
  });
});
