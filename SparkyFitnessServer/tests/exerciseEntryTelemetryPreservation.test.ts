import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import exerciseEntryDb, {
  EXERCISE_ENTRY_TELEMETRY_COLUMNS,
} from '../models/exerciseEntry.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock(
  '../services/exerciseCalorieLinkService.js',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../services/exerciseCalorieLinkService.js')
    >()),
    lockCalorieLinkParticipantsWithClient: vi.fn(),
  })
);

function makeExistingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'entry-1',
    user_id: 'user-1',
    exercise_id: 'ex-1',
    duration_minutes: 30,
    calories_burned: 250,
    entry_date: '2026-08-04',
    notes: 'Source: Health Connect, Activity Type: Running',
    workout_plan_assignment_id: null,
    image_url: null,
    distance: 5.0,
    avg_heart_rate: 150,
    exercise_name: 'Running',
    calories_per_hour: 500,
    category: 'Cardio',
    modality: 'duration_distance',
    source: 'Health Connect',
    source_id: 'hc-run-1',
    force: null,
    level: null,
    mechanic: null,
    equipment: null,
    primary_muscles: null,
    secondary_muscles: null,
    instructions: null,
    images: null,
    sort_order: 0,
    steps: null,
    water_estimated: null,
    superset_group: null,
    entry_time: '09:00:00',
    record_timezone: 'UTC',
    watch_duration_minutes: null,
    manual_fields: null,
    calorie_link_id: null,
    load_convention: 'total',
    avg_speed_mps: null,
    max_speed_mps: null,
    avg_moving_speed_mps: null,
    moving_time_seconds: null,
    ...overrides,
  };
}

function extractTelemetryParam(
  params: unknown[],
  column: (typeof EXERCISE_ENTRY_TELEMETRY_COLUMNS)[number]
): unknown {
  const index = EXERCISE_ENTRY_TELEMETRY_COLUMNS.indexOf(column);
  expect(index).toBeGreaterThanOrEqual(0);
  // Telemetry parameters start at $32 (0-based index 31) in _updateExerciseEntryWithClient.
  return params[31 + index];
}

describe('_updateExerciseEntryWithClient — preserveExistingTelemetryColumns', () => {
  const client = { query: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function stubRow(row: Record<string, unknown>) {
    client.query.mockImplementation((sql: string) => {
      if (/SELECT \* FROM exercise_entries WHERE id = \$1/i.test(sql)) {
        return { rows: [row] };
      }
      if (/UPDATE exercise_entries SET/i.test(sql)) {
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      return { rows: [row] };
    });
  }

  it('preserves stored device speed and moving-time summaries when speed failed on re-sync', async () => {
    stubRow(
      makeExistingRow({
        avg_speed_mps: '3.65',
        max_speed_mps: '5.20',
        avg_moving_speed_mps: '3.75',
        moving_time_seconds: 1740,
      })
    );

    await exerciseEntryDb._updateExerciseEntryWithClient(
      client as unknown as PoolClient,
      'entry-1',
      'user-1',
      {
        avg_speed_mps: 3.12,
        max_speed_mps: 3.85,
        avg_moving_speed_mps: 3.12,
        moving_time_seconds: 1680,
      },
      'user-1',
      'Health Connect',
      {
        preserveExistingTelemetryColumns: [
          'avg_speed_mps',
          'max_speed_mps',
          'avg_moving_speed_mps',
          'moving_time_seconds',
        ],
      }
    );

    const updateCall = client.query.mock.calls.find(([sql]) =>
      /UPDATE exercise_entries SET/i.test(String(sql))
    );
    expect(updateCall).toBeDefined();
    const params = updateCall![1] as unknown[];
    expect(extractTelemetryParam(params, 'avg_speed_mps')).toBe('3.65');
    expect(extractTelemetryParam(params, 'max_speed_mps')).toBe('5.20');
    expect(extractTelemetryParam(params, 'avg_moving_speed_mps')).toBe('3.75');
    expect(extractTelemetryParam(params, 'moving_time_seconds')).toBe(1740);
  });

  it('populates GPS fallback speeds and moving time on update when stored summaries are null', async () => {
    stubRow(
      makeExistingRow({
        avg_speed_mps: null,
        max_speed_mps: null,
        avg_moving_speed_mps: null,
        moving_time_seconds: null,
      })
    );

    await exerciseEntryDb._updateExerciseEntryWithClient(
      client as unknown as PoolClient,
      'entry-1',
      'user-1',
      {
        avg_speed_mps: 3.12,
        max_speed_mps: 3.85,
        avg_moving_speed_mps: 3.12,
        moving_time_seconds: 1680,
      },
      'user-1',
      'Health Connect',
      {
        preserveExistingTelemetryColumns: [
          'avg_speed_mps',
          'max_speed_mps',
          'avg_moving_speed_mps',
          'moving_time_seconds',
        ],
      }
    );

    const updateCall = client.query.mock.calls.find(([sql]) =>
      /UPDATE exercise_entries SET/i.test(String(sql))
    );
    expect(updateCall).toBeDefined();
    const params = updateCall![1] as unknown[];
    expect(extractTelemetryParam(params, 'avg_speed_mps')).toBe(3.12);
    expect(extractTelemetryParam(params, 'max_speed_mps')).toBe(3.85);
    expect(extractTelemetryParam(params, 'avg_moving_speed_mps')).toBe(3.12);
    expect(extractTelemetryParam(params, 'moving_time_seconds')).toBe(1680);
  });
});
