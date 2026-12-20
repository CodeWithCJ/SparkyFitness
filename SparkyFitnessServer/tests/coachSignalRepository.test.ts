import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getClient: vi.fn(),
  query: vi.fn(),
  release: vi.fn(),
}));

vi.mock('../db/poolManager.js', () => ({
  getClient: mocks.getClient,
}));

import coachSignalRepository from '../models/coachSignalRepository.js';

describe('coachSignalRepository', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.query.mockResolvedValue({ rows: [] });
    mocks.getClient.mockResolvedValue({
      query: mocks.query,
      release: mocks.release,
    });
  });

  it('bounds getRecentExerciseSessions with sinceDay, optional throughDay, and row limit', async () => {
    mocks.query.mockResolvedValue({
      rows: [
        {
          id: 'e1',
          exercise_name: 'Squats',
          category: 'Strength',
          notes: null,
          entry_date: '2026-11-25',
          entry_time: null,
          record_timezone: null,
          duration_minutes: 45,
          avg_heart_rate: null,
          workout_effort: 8,
          provider_name: null,
          detail_data: null,
          exercise_source_id: null,
          has_touched_set: true,
          session: {
            source: 'Workout Plan',
            finished_at: '2026-11-25T18:00:00Z',
            edited: true,
            has_plan_assignment: true,
            has_touched_set: false,
          },
        },
      ],
    });

    const rows = await coachSignalRepository.getRecentExerciseSessions(
      'u1',
      '2026-11-22',
      '2026-11-26'
    );

    expect(mocks.query).toHaveBeenCalledOnce();
    const [sql, params] = mocks.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('ee.entry_date >= $2');
    expect(sql).toContain('ee.entry_date <= $3::date');
    expect(sql).toContain('LIMIT $4');
    expect(params).toEqual(['u1', '2026-11-22', '2026-11-26', 500]);
    expect(rows[0]).toMatchObject({
      id: 'e1',
      sets: [{ started_at: '1', completed_at: '1' }],
      session: {
        source: 'Workout Plan',
        finished_at: '2026-11-25T18:00:00Z',
        edited: true,
        has_plan_assignment: true,
        sets: [],
      },
    });
    expect(mocks.release).toHaveBeenCalledOnce();
  });

  it('bounds getEntriesCreatedSince by entry_date and gates preset updated_at on recent finished_at', async () => {
    const since = new Date('2026-11-25T17:00:00Z');
    await coachSignalRepository.getEntriesCreatedSince('u1', since);

    expect(mocks.query).toHaveBeenCalledOnce();
    const [sql, params] = mocks.query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(['u1', since]);
    expect(sql).toContain(
      "ee.entry_date >= (($2::timestamptz AT TIME ZONE 'UTC') - INTERVAL '2 days')::date"
    );
    expect(sql).toContain('epe.finished_at IS NOT NULL');
    expect(sql).toContain(
      "epe.finished_at >= $2::timestamptz - INTERVAL '48 hours'"
    );
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('coach_nudges');
    expect(sql).not.toMatch(/OR\s+epe\.updated_at\s*>\s*\$2\b/);
    expect(mocks.release).toHaveBeenCalledOnce();
  });
});
