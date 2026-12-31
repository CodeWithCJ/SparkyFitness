import { beforeEach, describe, expect, it, vi } from 'vitest';
import { percentMaxFloors } from '@workspace/shared';
import {
  getMuscleRecoveryRows,
  type MuscleRecoveryRow,
} from '../models/muscleRecoveryRepository.js';
import { getMuscleRecovery } from '../services/muscleRecoveryService.js';

vi.mock('../models/muscleRecoveryRepository.js', () => ({
  getMuscleRecoveryRows: vi.fn(),
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'America/New_York'),
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: {
    resolveZonesForUser: vi.fn(async () => ({ floors: percentMaxFloors(190) })),
  },
}));

const NOW = new Date('2026-12-21T02:00:00Z');

function row(overrides: Partial<MuscleRecoveryRow> = {}): MuscleRecoveryRow {
  return {
    entry_date: '2026-12-20',
    entry_time: '20:30:00',
    record_timezone: null,
    exercise_name: 'Squat',
    category: 'strength',
    notes: null,
    source: 'Manual',
    exercise_source_id: null,
    provider_name: null,
    detail_data: null,
    exercise_primary_muscles: '["quadriceps"]',
    exercise_secondary_muscles: null,
    duration_minutes: '30',
    avg_heart_rate: null,
    zone_seconds: null,
    calorie_link_id: null,
    calorie_link_role: null,
    sets: Array.from({ length: 6 }, () => ({
      set_type: 'Working Set',
      reps: 5,
      duration: null,
      rpe: null,
      rir: null,
      completed_at: null,
      started_at: null,
    })),
    edited: false,
    session: null,
    ...overrides,
  };
}

async function quads(rows: MuscleRecoveryRow[]) {
  vi.mocked(getMuscleRecoveryRows).mockResolvedValue(rows);
  const result = await getMuscleRecovery('owner-1', 'delegate-1', NOW);
  return result.muscles.find((m) => m.muscle === 'quadriceps');
}

describe('getMuscleRecovery', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the last 7 days in the profile timezone as the caller', async () => {
    await quads([]);
    expect(getMuscleRecoveryRows).toHaveBeenCalledWith(
      'owner-1',
      'delegate-1',
      '2026-12-13',
      '2026-12-20'
    );
  });

  it('counts a logged lift', async () => {
    expect(await quads([row()])).toEqual({
      muscle: 'quadriceps',
      label: 'tired',
      last_trained_date: '2026-12-20',
      cause: 'lifting',
    });
  });

  it('ignores rows a plan only prefilled', async () => {
    const planned = { source: 'Workout Plan' };
    expect(await quads([row(planned)])).toMatchObject({
      label: 'fresh',
      last_trained_date: null,
    });
    expect(await quads([row({ ...planned, edited: true })])).toMatchObject({
      label: 'tired',
    });
  });

  it('recognises a synced run by its name and counts a linked copy once', async () => {
    const run = {
      exercise_name: 'Trail Running',
      category: 'cardio',
      source: 'garmin',
      duration_minutes: '30',
      calorie_link_id: 'link-1',
      sets: [],
    };
    expect(
      await quads([row(run), row({ ...run, source: 'strava' })])
    ).toMatchObject({ label: 'recovering', cause: 'running' });
  });
});
