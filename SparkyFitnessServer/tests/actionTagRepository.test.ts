import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  claimActionTagRun,
  createActionTag,
  releaseActionTagRun,
} from '../models/actionTagRepository.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const query = vi.fn();
const release = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getClient).mockResolvedValue({
    query,
    release,
  } as unknown as PoolClient);
});

describe('claimActionTagRun', () => {
  it('returns what it wrote, so a rollback can recognise its own claim', async () => {
    query.mockResolvedValue({
      rows: [
        {
          previous_run_at: '2026-10-30T11:59:00.000Z',
          claimed_at: '2026-10-30T12:00:00.123Z',
        },
      ],
    });
    const claim = await claimActionTagRun('user-1', 'tag-1', 10);
    expect(claim).toEqual({
      previousRunAt: new Date('2026-10-30T11:59:00.000Z'),
      claimedAt: new Date('2026-10-30T12:00:00.123Z'),
    });
    expect(String(query.mock.calls[0]?.[0])).toContain(
      "date_trunc('milliseconds', NOW())"
    );
  });

  it('returns null when the tag ran within the debounce window', async () => {
    query.mockResolvedValue({ rows: [] });
    expect(await claimActionTagRun('user-1', 'tag-1', 10)).toBeNull();
  });
});

describe('releaseActionTagRun', () => {
  it('restores the old time only while this claim is still the latest', async () => {
    const claim = {
      previousRunAt: new Date('2026-10-30T11:59:00.000Z'),
      claimedAt: new Date('2026-10-30T12:00:00.123Z'),
    };
    query.mockResolvedValue({ rowCount: 1 });
    await releaseActionTagRun('user-1', 'tag-1', claim);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('AND last_run_at = $4');
    expect(params).toEqual([
      'tag-1',
      'user-1',
      claim.previousRunAt,
      claim.claimedAt,
    ]);
    expect(release).toHaveBeenCalledOnce();
  });
});

describe('createActionTag', () => {
  it('matches INSERT target column count, VALUES placeholders, and parameter count', async () => {
    const now = '2026-12-05T12:00:00.000Z';
    const action = {
      type: 'water' as const,
      container_id: 1,
      drinks: 1,
    };
    query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // pg_advisory_xact_lock
      .mockResolvedValueOnce({ rows: [{ total: 0 }] }) // COUNT
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'tag-1',
            tag_code: '0123456789abcdef0123456789abcdef',
            label: 'Water bottle',
            action,
            ask_before_running: false,
            allow_amount_adjustment: true,
            allow_custom_timestamp: false,
            tap_to_log: true,
            preset_amounts: [250, 500],
            last_run_at: null,
            created_at: now,
            updated_at: now,
          },
        ],
      }) // INSERT
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const created = await createActionTag('user-1', {
      tag_code: '0123456789abcdef0123456789abcdef',
      label: 'Water bottle',
      action,
      ask_before_running: false,
      allow_amount_adjustment: true,
      allow_custom_timestamp: false,
      tap_to_log: true,
      preset_amounts: [250, 500],
    });

    expect(created.id).toBe('tag-1');
    expect(created.preset_amounts).toEqual([250, 500]);

    const insertCall = query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO action_tags')
    );
    expect(insertCall).toBeDefined();

    const [sql, params] = insertCall as [string, unknown[]];
    const match = sql.match(
      /INSERT INTO action_tags\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i
    );
    expect(match).not.toBeNull();

    const columns = match![1]
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    const placeholders = match![2]
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);

    expect(columns).toHaveLength(10);
    expect(placeholders).toHaveLength(columns.length);
    expect(params).toHaveLength(columns.length);
    expect(placeholders[8]).toBe('$9::jsonb');
    expect(placeholders[9]).toBe('$10');
    expect(params[8]).toBe(JSON.stringify([250, 500]));
    expect(params[9]).toBe('user-1');
    expect(release).toHaveBeenCalledOnce();
  });
});
