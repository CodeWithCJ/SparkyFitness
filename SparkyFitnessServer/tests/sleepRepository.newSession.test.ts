import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMockDbClient,
  type MockDbClient,
} from './helpers/mockDbClient.js';
import sleepRepository from '../models/sleepRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

// A nap two hours after waking: inside the 4-hour window that joins a
// session to the night.
const NAP = {
  entry_date: '2026-08-01',
  bedtime: new Date('2026-08-01T13:00:00Z'),
  wake_time: new Date('2026-08-01T13:40:00Z'),
  duration_in_seconds: 2400,
  time_asleep_in_seconds: 2400,
  source: 'garmin',
};

describe('upsertSleepEntry newSession', () => {
  let mockClient: MockDbClient;

  beforeEach(() => {
    mockClient = createMockDbClient([]);
    vi.mocked(getClient).mockResolvedValue(mockClient);
    mockClient.query.mockImplementation(async (text: string) => {
      // A stored night the session lookup would match.
      if (text.includes('FOR UPDATE')) return { rows: [{ id: 'night-1' }] };
      if (
        text.includes('INSERT INTO sleep_entries') ||
        text.includes('UPDATE sleep_entries')
      ) {
        return { rows: [{ id: 'sleep-2' }] };
      }
      return { rows: [] };
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const statements = () => mockClient.query.mock.calls.map((c) => String(c[0]));

  it('without it, a nearby session updates the stored night', async () => {
    await sleepRepository.upsertSleepEntry('user-1', 'user-1', NAP, {
      rescore: false,
    });
    expect(statements().some((t) => t.includes('UPDATE sleep_entries'))).toBe(
      true
    );
  });

  it('with it, the session is inserted on its own and the night is never looked up', async () => {
    const result = await sleepRepository.upsertSleepEntry(
      'user-1',
      'user-1',
      NAP,
      { rescore: false, newSession: true }
    );
    const sql = statements();
    expect(sql.some((t) => t.includes('pg_advisory_xact_lock'))).toBe(true);
    expect(sql.some((t) => t.includes('FOR UPDATE'))).toBe(false);
    expect(sql.some((t) => t.includes('INSERT INTO sleep_entries'))).toBe(true);
    expect(sql.some((t) => t.includes('UPDATE sleep_entries'))).toBe(false);
    expect(result.created).toBe(true);
  });
});
