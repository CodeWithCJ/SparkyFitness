import { beforeEach, expect, it, vi } from 'vitest';

const { getClient, query, release } = vi.hoisted(() => ({
  getClient: vi.fn(),
  query: vi.fn(),
  release: vi.fn(),
}));
vi.mock('../db/poolManager.js', () => ({ getClient }));

import {
  getRecoveryV4Mornings,
  getRecoveryV4SleepRevision,
  saveRecoveryV4Morning,
  type FixedRecoveryV4Point,
} from '../models/recoveryV4MorningRepository.js';

const user = 'aaaabbbb-cccc-4ddd-8eee-ffff00001111';
const date = '2024-02-29';
const sleepEntryIds = ['11111111-2222-4333-8444-555555555555'];
const point: FixedRecoveryV4Point = {
  date,
  score: 0,
  status: 'ok',
  core: -1,
  sleepLoss: null,
  vitalLoss: 0,
  feelingDelta: 0,
  referenceNights: 38,
  source: 'HealthKit',
  missing: ['resp'],
};

beforeEach(() => {
  vi.clearAllMocks();
  getClient.mockResolvedValue({
    query,
    release,
    getTransactionStatus: vi.fn().mockReturnValueOnce('I').mockReturnValue('T'),
  });
});

it('guards the insert with the same sleep and stage revision used before calculating', async () => {
  query.mockResolvedValueOnce({ rows: [{ revision: 'sleep-revision' }] });
  const revision = await getRecoveryV4SleepRevision(user, date);
  if (revision === null) throw new Error('Expected a bounded sleep revision');
  expect(query.mock.calls[0]?.[1]).toEqual([user, date]);
  const readSql = query.mock.calls[0]?.[0] as string;
  const canonicalRevision = readSql.slice(
    'SELECT '.length,
    -' AS revision'.length
  );
  expect(canonicalRevision).toContain('n.avg_overnight_hrv');
  expect(canonicalRevision).toContain('s.stage_type');
  expect(canonicalRevision).toContain(
    'WHEN bool_or(stage.overflowed) THEN NULL'
  );
  expect(canonicalRevision).not.toContain('xmin');

  query
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ rowCount: 0 })
    .mockResolvedValueOnce({ command: 'COMMIT' });
  await expect(
    saveRecoveryV4Morning(user, point, revision, 'UTC', sleepEntryIds)
  ).resolves.toBe(false);
  expect(query.mock.calls[1]?.[0]).toBe('BEGIN');
  expect(query.mock.calls[2]).toEqual([
    'SELECT pg_advisory_xact_lock(hashtext($1))',
    [`recovery-v4-snapshots:${user}`],
  ]);
  expect(query.mock.calls[3]?.[0]).toContain(`$4::text = ${canonicalRevision}`);
  expect(query.mock.calls[3]?.[0]).toContain(
    'statement_timestamp() AT TIME ZONE'
  );
  expect(query.mock.calls[3]?.[0]).toContain(
    '$3::jsonb, statement_timestamp()'
  );
  expect(query.mock.calls[3]?.[0]).toContain(
    'ON CONFLICT (user_id, wake_date) DO NOTHING'
  );
  expect(query.mock.calls[3]?.[1]).toEqual([
    user,
    date,
    JSON.stringify(point),
    revision,
    'UTC',
    sleepEntryIds,
  ]);
  expect(query.mock.calls[4]?.[0]).toBe('COMMIT');
  expect(release).toHaveBeenCalledTimes(2);
});

it('does not interpret missing snapshot policies as an empty history', async () => {
  query.mockResolvedValue({ rows: [{ ready: false }] });
  await expect(getRecoveryV4Mornings(user, date, date)).rejects.toThrow(
    'Morning Recovery database policies are not installed'
  );
  expect(query).toHaveBeenLastCalledWith('ROLLBACK');
});
