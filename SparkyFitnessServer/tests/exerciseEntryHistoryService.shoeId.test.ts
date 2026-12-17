import { vi, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  exerciseHistoryResponseSchema,
  exerciseSessionResponseSchema,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import {
  getExerciseEntriesByDateV2,
  getExerciseEntryHistory,
  getGroupedExerciseSessionByIdWithClient,
} from '../services/exerciseEntryHistoryService.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const USER_ID = '99999999-9999-4999-8999-999999999999';
const EXERCISE_ID = '11111111-1111-4111-8111-111111111111';
const PRESET_ENTRY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CHILD_WITH_SHOE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CHILD_WITHOUT_SHOE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const INDIVIDUAL_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SHOE_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const ENTRY_DATE = '2026-11-28';

function makeEntryRow(
  id: string,
  presetEntryId: string | null,
  shoeId: string | null | undefined
) {
  const row: Record<string, unknown> = {
    id,
    user_id: USER_ID,
    exercise_id: EXERCISE_ID,
    duration_minutes: 30,
    calories_burned: 300,
    entry_date: ENTRY_DATE,
    notes: null,
    distance: 5,
    avg_heart_rate: null,
    steps: null,
    source: 'manual',
    image_url: null,
    exercise_preset_entry_id: presetEntryId,
    sort_order: 0,
    created_at: '2026-11-28T10:00:00Z',
    exercise_name: 'Running',
    category: 'Cardio',
    modality: 'duration_distance',
    images: null,
    primary_muscles: null,
    secondary_muscles: null,
    equipment: null,
    instructions: null,
    force: null,
    level: null,
    mechanic: null,
    sets: [],
  };
  if (shoeId !== undefined) {
    row.shoe_id = shoeId;
  }
  return row;
}

const presetRow = {
  id: PRESET_ENTRY_ID,
  workout_preset_id: null,
  name: 'Run club',
  description: null,
  notes: null,
  source: 'manual',
  location: null,
  entry_date: ENTRY_DATE,
  created_at: '2026-11-28T09:00:00Z',
  finished_at: '2026-11-28T11:00:00Z',
  revision: 1,
};

const childRows = [
  makeEntryRow(CHILD_WITH_SHOE_ID, PRESET_ENTRY_ID, SHOE_ID),
  makeEntryRow(CHILD_WITHOUT_SHOE_ID, PRESET_ENTRY_ID, null),
];
const individualRow = makeEntryRow(INDIVIDUAL_ID, null, SHOE_ID);

function makeClient() {
  return {
    query: vi.fn((sql: string) => {
      // History phase 1 (session stubs) and the session count.
      if (/SELECT COUNT\(\*\)::int AS count FROM sessions/.test(sql)) {
        return Promise.resolve({ rows: [{ count: 2 }] });
      }
      if (/WITH sessions AS/.test(sql)) {
        return Promise.resolve({
          rows: [
            {
              id: PRESET_ENTRY_ID,
              entry_date: ENTRY_DATE,
              created_at: '2026-11-28T09:00:00Z',
              session_type: 'preset',
            },
            {
              id: INDIVIDUAL_ID,
              entry_date: ENTRY_DATE,
              created_at: '2026-11-28T08:00:00Z',
              session_type: 'individual',
            },
          ],
        });
      }
      if (/FROM exercise_preset_entries/.test(sql)) {
        return Promise.resolve({ rows: [presetRow] });
      }
      if (/FROM exercise_entries ee/.test(sql)) {
        if (/ee\.exercise_preset_entry_id = ANY/.test(sql)) {
          return Promise.resolve({ rows: childRows });
        }
        if (/ee\.id = ANY/.test(sql)) {
          return Promise.resolve({ rows: [individualRow] });
        }
        if (/ee\.exercise_preset_entry_id = \$2/.test(sql)) {
          return Promise.resolve({ rows: childRows });
        }
        // by-date: every entry of the day, children and standalone alike.
        return Promise.resolve({ rows: [...childRows, individualRow] });
      }
      return Promise.resolve({ rows: [] });
    }),
    release: vi.fn(),
  };
}

function shoeIdsOf(sessions: z.infer<typeof exerciseSessionResponseSchema>[]) {
  return sessions.map((session) =>
    session.type === 'preset'
      ? session.exercises.map((exercise) => exercise.shoe_id)
      : session.shoe_id
  );
}

describe('exercise entry reads return shoe_id', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps shoe_id on history entries, grouped and individual', async () => {
    const client = makeClient();
    vi.mocked(getClient).mockResolvedValue(client as never);

    const result = await getExerciseEntryHistory(USER_ID, 1, 20);
    // The route parses with this schema before responding.
    const parsed = exerciseHistoryResponseSchema.parse(result);

    expect(shoeIdsOf(parsed.sessions)).toEqual([[SHOE_ID, null], SHOE_ID]);
  });

  it('keeps shoe_id on by-date entries', async () => {
    const client = makeClient();
    vi.mocked(getClient).mockResolvedValue(client as never);

    const result = await getExerciseEntriesByDateV2(USER_ID, ENTRY_DATE);
    const parsed = z.array(exerciseSessionResponseSchema).parse(result);

    expect(shoeIdsOf(parsed)).toEqual([[SHOE_ID, null], SHOE_ID]);
  });

  it('keeps bike_id on by-date entries', async () => {
    const BIKE_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const linked = { ...individualRow, bike_id: BIKE_ID };
    const client = {
      query: vi.fn((sql: string) => {
        if (/FROM exercise_preset_entries/.test(sql)) {
          return Promise.resolve({ rows: [] });
        }
        if (/FROM exercise_entries ee/.test(sql)) {
          return Promise.resolve({ rows: [linked] });
        }
        return Promise.resolve({ rows: [] });
      }),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(client as never);

    const result = await getExerciseEntriesByDateV2(USER_ID, ENTRY_DATE);
    const parsed = z.array(exerciseSessionResponseSchema).parse(result);

    expect(parsed).toHaveLength(1);
    expect(parsed[0].type === 'individual' && parsed[0].bike_id).toBe(BIKE_ID);
  });

  it('keeps shoe_id on the exercises of a grouped session', async () => {
    const client = makeClient();

    const session = await getGroupedExerciseSessionByIdWithClient(
      client,
      USER_ID,
      PRESET_ENTRY_ID
    );

    expect(session!.exercises.map((e) => e.shoe_id)).toEqual([SHOE_ID, null]);
  });

  it('maps rows without the column to shoe_id null', async () => {
    const client = {
      query: vi.fn((sql: string) => {
        if (/FROM exercise_preset_entries/.test(sql)) {
          return Promise.resolve({ rows: [presetRow] });
        }
        if (/FROM exercise_entries ee/.test(sql)) {
          return Promise.resolve({
            rows: [
              makeEntryRow(CHILD_WITHOUT_SHOE_ID, PRESET_ENTRY_ID, undefined),
            ],
          });
        }
        return Promise.resolve({ rows: [] });
      }),
    };

    const session = await getGroupedExerciseSessionByIdWithClient(
      client,
      USER_ID,
      PRESET_ENTRY_ID
    );

    expect(session!.exercises[0].shoe_id).toBeNull();
  });
});
