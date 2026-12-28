import { beforeEach, expect, it, vi } from 'vitest';

const {
  getSystemClient,
  query,
  release,
  withFixedActor,
  finalize,
  isShuttingDown,
  log,
} = vi.hoisted(() => ({
  getSystemClient: vi.fn(),
  query: vi.fn(),
  release: vi.fn(),
  withFixedActor: vi.fn((_id: string, work: () => unknown) => work()),
  finalize: vi.fn(),
  isShuttingDown: vi.fn(),
  log: vi.fn(),
}));
vi.mock('../db/poolManager.js', () => ({ getSystemClient, withFixedActor }));
vi.mock('../services/recoveryV4Service.js', () => ({
  finalizeNativeRecoveryV4: finalize,
}));
vi.mock('../utils/shutdownHooks.js', () => ({ isShuttingDown }));
vi.mock('../config/logging.js', () => ({ log }));

const first = {
  user_id: '00000000-0000-0000-0000-000000000001',
  wake_date: '2026-01-02',
};
const second = { ...first, user_id: '00000000-0000-0000-0000-000000000002' };

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  query.mockReset();
  finalize.mockReset();
  isShuttingDown.mockReset().mockReturnValue(false);
  getSystemClient.mockResolvedValue({ query, release });
});

it('limits discovery, then runs the finalizer under each user and releases the system connection first', async () => {
  const { runRecoveryV4MorningJob } =
    await import('../services/recoveryV4MorningJob.js');
  query.mockResolvedValueOnce({ rows: [first, second] });
  finalize.mockImplementation(() => {
    expect(release).toHaveBeenCalledTimes(1);
  });

  await runRecoveryV4MorningJob();

  expect(query).toHaveBeenCalledWith(
    expect.stringContaining(
      'SELECT DISTINCT n.user_id, n.entry_date AS wake_date'
    ),
    [null, null, 24]
  );
  expect(String(query.mock.calls[0]?.[0])).toContain('NOT EXISTS');
  expect(String(query.mock.calls[0]?.[0])).toContain(
    "n.wake_time BETWEEN CURRENT_TIMESTAMP - INTERVAL '26 hours'"
  );
  expect(withFixedActor.mock.calls.map(([id]) => id)).toEqual([
    first.user_id,
    second.user_id,
  ]);
  expect(finalize.mock.calls).toEqual([
    [first.user_id, first.wake_date],
    [second.user_id, second.wake_date],
  ]);
});

it('advances past a full batch even when someone fails, then wraps at the end', async () => {
  const { runRecoveryV4MorningJob } =
    await import('../services/recoveryV4MorningJob.js');
  const batch = Array.from({ length: 24 }, (_, i) => ({
    ...first,
    user_id: `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`,
  }));
  query.mockResolvedValueOnce({ rows: batch });
  query.mockResolvedValueOnce({ rows: [] });
  query.mockResolvedValueOnce({ rows: [] });
  finalize.mockRejectedValueOnce(new Error('Sensitive details'));

  await runRecoveryV4MorningJob();
  await runRecoveryV4MorningJob();
  await runRecoveryV4MorningJob();

  expect(finalize).toHaveBeenCalledTimes(24);
  expect(query.mock.calls.map((call) => call[1])).toEqual([
    [null, null, 24],
    [batch[23]?.user_id, first.wake_date, 24],
    [null, null, 24],
  ]);
  expect(log).toHaveBeenCalledTimes(1);
  expect(log.mock.calls[0]?.[1]).not.toContain('Sensitive details');
  expect(log.mock.calls[0]?.[1]).not.toContain(first.user_id);
});

it('does not pick up a new candidate after shutdown begins', async () => {
  const { runRecoveryV4MorningJob } =
    await import('../services/recoveryV4MorningJob.js');
  query.mockResolvedValueOnce({ rows: [first, second] });
  finalize.mockImplementationOnce(() => {
    isShuttingDown.mockReturnValue(true);
  });

  await runRecoveryV4MorningJob();
  await runRecoveryV4MorningJob();

  expect(finalize).toHaveBeenCalledTimes(1);
  expect(getSystemClient).toHaveBeenCalledTimes(1);
});

it('groups failures by a safe reason without including database messages or account IDs', async () => {
  const { runRecoveryV4MorningJob } =
    await import('../services/recoveryV4MorningJob.js');
  query.mockResolvedValueOnce({ rows: [first, second] });
  finalize.mockRejectedValue(
    Object.assign(new Error('Sensitive details'), {
      code: '42501',
      detail: first.user_id,
    })
  );
  await runRecoveryV4MorningJob();
  expect(log).toHaveBeenCalledExactlyOnceWith(
    'warn',
    '[CRON] Recovery V4 morning finalization failed for 2 candidate(s): database permission denied.'
  );
});

it('classifies a failed candidate scan without disclosing database details', async () => {
  const { runRecoveryV4MorningJob } =
    await import('../services/recoveryV4MorningJob.js');
  query.mockRejectedValueOnce(
    Object.assign(new Error(first.user_id), { code: '42P01' })
  );
  await runRecoveryV4MorningJob();
  expect(release).toHaveBeenCalledOnce();
  expect(finalize).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledExactlyOnceWith(
    'error',
    '[CRON] Recovery V4 morning candidate scan failed: database table missing.'
  );
});
