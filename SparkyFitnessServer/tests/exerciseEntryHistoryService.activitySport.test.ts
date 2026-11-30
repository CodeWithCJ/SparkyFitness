import { vi, describe, expect, it } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { getExerciseEntriesByDateV2 } from '../services/exerciseEntryHistoryService.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging', () => ({ log: vi.fn() }));

const USER_ID = '99999999-9999-4999-8999-999999999999';
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const LIFT_ID = '22222222-2222-4222-8222-222222222222';

function entryRow(id: string, name: string, distance: number | null) {
  return {
    id,
    user_id: USER_ID,
    exercise_id: '33333333-3333-4333-8333-333333333333',
    duration_minutes: 30,
    calories_burned: 300,
    entry_date: '2026-11-20',
    notes: null,
    distance,
    avg_heart_rate: null,
    steps: null,
    source: 'garmin',
    exercise_preset_entry_id: null,
    created_at: '2026-11-20T07:00:00Z',
    exercise_name: name,
    category: 'Cardio',
    modality: 'duration_distance',
    sets: [],
  };
}

describe('diary activity_sport and VO2 flag', () => {
  it('reads the sport from the unmasked provider row, only for distance entries', async () => {
    const sportQueries: unknown[][] = [];
    const client = {
      query: vi.fn((sql: string, params: unknown[]) => {
        if (/LEFT JOIN LATERAL/.test(sql)) {
          sportQueries.push(params);
          return Promise.resolve({
            rows: [
              {
                id: RUN_ID,
                exercise_name: 'Morning activity',
                category: 'Cardio',
                notes: null,
                provider_name: 'garmin',
                detail_data: {
                  activity: { activityType: { typeKey: 'running' } },
                },
                exercise_source_id: null,
              },
            ],
          });
        }
        if (/FROM exercise_entries ee/.test(sql)) {
          return Promise.resolve({
            rows: [
              {
                ...entryRow(RUN_ID, 'Morning activity', 5),
                exclude_from_vo2_estimate: true,
              },
              entryRow(LIFT_ID, 'Bench Press', null),
            ],
          });
        }
        return Promise.resolve({ rows: [] });
      }),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(client as never);

    const sessions = await getExerciseEntriesByDateV2(USER_ID, '2026-11-20');
    const byId = new Map(sessions.map((s) => [s.id, s]));

    expect(sportQueries).toEqual([[[RUN_ID]]]);
    expect(byId.get(RUN_ID)).toMatchObject({
      activity_sport: 'running',
      exclude_from_vo2_estimate: true,
    });
    expect(byId.get(LIFT_ID)).not.toHaveProperty('activity_sport');
    // A row without the column (older data) reads as included.
    expect(byId.get(LIFT_ID)).toMatchObject({
      exclude_from_vo2_estimate: false,
    });
  });
});
