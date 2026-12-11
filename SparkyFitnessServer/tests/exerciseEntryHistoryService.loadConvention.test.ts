import { vi, beforeEach, describe, expect, it } from 'vitest';
import { getGroupedExerciseSessionByIdWithClient } from '../services/exerciseEntryHistoryService.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const USER_ID = '99999999-9999-4999-8999-999999999999';
const PRESET_ENTRY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ENTRY_DATE = '2026-12-11';

const presetRow = {
  id: PRESET_ENTRY_ID,
  workout_preset_id: null,
  name: 'Shoulders',
  description: null,
  notes: null,
  source: 'manual',
  location: null,
  entry_date: ENTRY_DATE,
  created_at: '2026-12-11T09:00:00Z',
  finished_at: null,
  revision: 1,
};

function entryRow(id: string, loadConvention: unknown) {
  const row: Record<string, unknown> = {
    id,
    user_id: USER_ID,
    exercise_id: '11111111-1111-4111-8111-111111111111',
    duration_minutes: 0,
    calories_burned: 0,
    entry_date: ENTRY_DATE,
    notes: null,
    distance: null,
    avg_heart_rate: null,
    steps: null,
    source: 'manual',
    image_url: null,
    exercise_preset_entry_id: PRESET_ENTRY_ID,
    sort_order: 0,
    created_at: '2026-12-11T10:00:00Z',
    exercise_name: 'Arnold Press (Dumbbell)',
    category: 'strength',
    modality: 'weight_reps',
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
  if (loadConvention !== undefined) row.load_convention = loadConvention;
  return row;
}

function clientWith(rows: Record<string, unknown>[]) {
  return {
    query: vi.fn((sql: string) => {
      if (/FROM exercise_preset_entries/.test(sql)) {
        return Promise.resolve({ rows: [presetRow] });
      }
      if (/FROM exercise_entries ee/.test(sql)) {
        return Promise.resolve({ rows });
      }
      return Promise.resolve({ rows: [] });
    }),
    release: vi.fn(),
  };
}

describe('a grouped session carries how each exercise counts weight and reps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('puts load_convention in each exercise snapshot', async () => {
    const client = clientWith([
      entryRow('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'per_side'),
      entryRow('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'per_hand'),
      entryRow('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'total'),
    ]);

    const session = await getGroupedExerciseSessionByIdWithClient(
      client,
      USER_ID,
      PRESET_ENTRY_ID
    );

    expect(
      session!.exercises.map((e) => e.exercise_snapshot?.load_convention)
    ).toEqual(['per_side', 'per_hand', 'total']);
  });

  it('leaves it out when the row has none or an unknown value', async () => {
    const client = clientWith([
      entryRow('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', undefined),
      entryRow('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'sideways'),
    ]);

    const session = await getGroupedExerciseSessionByIdWithClient(
      client,
      USER_ID,
      PRESET_ENTRY_ID
    );

    for (const exercise of session!.exercises) {
      expect(exercise.exercise_snapshot).not.toHaveProperty('load_convention');
    }
  });
});
