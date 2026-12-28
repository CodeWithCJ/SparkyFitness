import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { createOrReplayMealCopy } from '../services/mealCopyService.js';
import { claimMealCopy } from '../models/mealCopyRepository.js';
import { createMockDbClient } from './helpers/mockDbClient.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../models/mealCopyRepository.js', () => ({ claimMealCopy: vi.fn() }));

it('preserves the copy error and discards the client once if rollback also fails', async () => {
  const client = createMockDbClient();
  vi.mocked(getClient).mockResolvedValue(client);
  const failure = new Error('insert failed');
  vi.mocked(claimMealCopy).mockRejectedValueOnce(failure);
  client.query
    .mockResolvedValueOnce({ rows: [] })
    .mockRejectedValueOnce(new Error('connection lost'));
  const owner = randomUUID();
  const actor = randomUUID();
  await expect(
    createOrReplayMealCopy(owner, actor, {
      client_id: randomUUID(),
      expectedOwnerId: owner,
      kind: 'day',
      sourceDate: '2026-11-13',
      targetDate: '2026-11-14',
    })
  ).rejects.toBe(failure);
  expect(getClient).toHaveBeenCalledExactlyOnceWith(owner, actor);
  expect(client.query.mock.calls).toEqual([['BEGIN'], ['ROLLBACK']]);
  expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
});
