import { describe, expect, it } from 'vitest';
import { dropLinkedLoggedRuns } from '../models/reportRepository.js';

const base = {
  day: '2026-12-09',
  distanceKm: 10,
  durationMinutes: 50,
  avgHeartRate: 150 as number | null,
  elevationGainMeters: null,
  exerciseName: 'Running' as string | null,
  category: 'cardio' as string | null,
  notes: null,
  providerName: null,
  detailData: null,
  exerciseSourceId: null,
  excludeFromVo2: false,
  runningPart: null,
  linkKey: 'link-1|2026-12-09' as string | null,
  logged: false,
  roleBased: true,
};

const unclassified = {
  exerciseName: 'Workout',
  category: 'cardio',
};

describe('dropLinkedLoggedRuns, two synced workouts', () => {
  it('keeps the row read as running when the other is unclassified', () => {
    const primaryRun = { ...base, avgHeartRate: 150 };
    const secondary = { ...base, ...unclassified, avgHeartRate: 155 };
    for (const rows of [
      [primaryRun, secondary],
      [secondary, primaryRun],
    ]) {
      const out = dropLinkedLoggedRuns(rows);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ exerciseName: 'Running' });
    }
  });

  it('keeps one row when both are runs and merges what the dropped one holds', () => {
    const a = {
      ...base,
      avgHeartRate: null,
      excludeFromVo2: true,
    };
    const b = { ...base, avgHeartRate: 148 };
    const out = dropLinkedLoggedRuns([a, b]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ avgHeartRate: 148 });
    expect(out[0]!.excludeFromVo2).toBe(true);
    expect(out[0]).not.toHaveProperty('roleBased');
  });

  it('treats a zero heart rate as missing', () => {
    const a = { ...base, avgHeartRate: 0 };
    const b = { ...base, avgHeartRate: 142 };
    const [row] = dropLinkedLoggedRuns([a, b]);
    expect(row).toMatchObject({ avgHeartRate: 142 });
  });

  it('keeps both runs of a logged session when only its side has runs', () => {
    const run = { ...base, logged: true };
    expect(dropLinkedLoggedRuns([run, { ...run }])).toHaveLength(2);
  });

  it('leaves rows of different links, and a lone row, alone', () => {
    const other = { ...base, linkKey: 'link-2|2026-12-09' };
    expect(dropLinkedLoggedRuns([base, other])).toHaveLength(2);
    expect(dropLinkedLoggedRuns([base])).toHaveLength(1);
  });
});
