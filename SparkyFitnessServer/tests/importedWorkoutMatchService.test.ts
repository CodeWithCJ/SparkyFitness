import { describe, expect, it, vi } from 'vitest';
import { findMatchingWorkout } from '../services/importedWorkoutMatchService.js';
import type { NearbyWorkoutRow } from '../models/importedWorkoutRepository.js';

vi.mock('../models/importedWorkoutRepository.js', () => ({
  getWorkoutsBetween: vi.fn(),
  hasImportedWorkout: vi.fn(),
}));

const ZONE = 'America/New_York';
const workout = {
  source: 'workout_file',
  sourceId: 'gpx_1',
  startTime: new Date('2026-01-15T12:00:30Z'),
  sport: 'running',
  durationsSeconds: [3600, 3900],
};
const row = (over: Partial<NearbyWorkoutRow> = {}): NearbyWorkoutRow => ({
  id: 'entry-1',
  exercise_name: 'Running',
  preset_name: null,
  exercise_preset_entry_id: null,
  entry_date: '2026-01-15',
  entry_time: '07:00:00',
  record_timezone: null,
  duration_minutes: 60,
  elapsed_time_seconds: null,
  source: 'garmin',
  lap_start: null,
  track_start: null,
  ...over,
});
const match = (...rows: NearbyWorkoutRow[]) =>
  findMatchingWorkout(workout, rows, ZONE)?.exerciseEntryId ?? null;

describe('findMatchingWorkout', () => {
  it('matches on the diary time in the profile time zone', () => {
    expect(match(row())).toBe('entry-1');
  });

  it('prefers the recorded start over the diary time', () => {
    const elsewhere = { entry_time: '18:00:00' };
    expect(
      match(row({ ...elsewhere, track_start: '2026-01-15T12:01:00.000Z' }))
    ).toBe('entry-1');
    expect(
      match(row({ ...elsewhere, lap_start: new Date('2026-01-15T12:00:00Z') }))
    ).toBe('entry-1');
    expect(match(row({ track_start: '2026-01-15T14:00:00.000Z' }))).toBeNull();
  });

  it('needs a close start, a like length and no other sport', () => {
    expect(match(row({ entry_time: '07:05:00' }))).toBeNull();
    expect(match(row({ entry_time: null }))).toBeNull();
    expect(match(row({ duration_minutes: 30 }))).toBeNull();
    expect(match(row({ exercise_name: 'Cycling' }))).toBeNull();
    expect(match(row({ exercise_name: 'Lunch thing' }))).toBe('entry-1');
  });

  it('takes the closest start', () => {
    expect(
      match(
        row({ id: 'far', track_start: '2026-01-15T12:03:00Z' }),
        row({ id: 'near', track_start: '2026-01-15T12:00:31Z' })
      )
    ).toBe('near');
  });

  it('counts the exercises of one session as one workout', () => {
    const part = (id: string) =>
      row({
        id,
        exercise_name: 'Bench Press',
        preset_name: 'Push Day',
        exercise_preset_entry_id: 'session',
        duration_minutes: 30,
      });
    const found = findMatchingWorkout(
      { ...workout, sport: 'strength_training' },
      [part('a'), part('b')],
      ZONE
    );
    expect(found).toMatchObject({ exerciseEntryId: 'a', name: 'Push Day' });
  });
});
