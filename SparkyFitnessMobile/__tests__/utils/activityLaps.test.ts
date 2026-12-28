import { lapAtTime, lapBands, lapRows } from '../../src/utils/activityLaps';

const START = Date.parse('2026-12-01T07:00:00Z');
const iso = (seconds: number) => new Date(START + seconds * 1000).toISOString();

const stored = (
  lapIndex: number,
  from: number,
  to: number,
  extra: {
    distance_meters?: number | null;
    avg_heart_rate?: number | null;
    lap_type?: string | null;
  } = {}
) => ({
  lap_index: lapIndex,
  start_time: iso(from),
  end_time: iso(to),
  duration_seconds: to - from,
  distance_meters: 1000,
  avg_heart_rate: 150,
  ...extra,
});

describe('lapRows', () => {
  it('folds a lap of a few seconds into the one before', () => {
    const rows = lapRows([
      stored(1, 0, 600, { distance_meters: 1600, avg_heart_rate: 150 }),
      stored(2, 600, 1200, { distance_meters: 1600, avg_heart_rate: 160 }),
      stored(3, 1200, 1208, { distance_meters: 10, avg_heart_rate: 120 }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      index: 2,
      durationSeconds: 608,
      distanceMeters: 1610,
      endMs: START + 1_208_000,
    });
    expect(rows[1]?.avgHeartRate).toBeCloseTo((160 * 600 + 120 * 8) / 608);
  });

  it('keeps a short lap of another kind as its own step', () => {
    const rows = lapRows([
      stored(1, 0, 600, { lap_type: 'warmup' }),
      stored(2, 600, 610, { lap_type: 'active' }),
      stored(3, 610, 1210, { lap_type: 'cooldown' }),
    ]);
    expect(rows.map((row) => row.lapType)).toEqual([
      'warmup',
      'active',
      'cooldown',
    ]);
  });

  it('shows no table when folding leaves a single lap', () => {
    expect(lapRows([stored(1, 0, 600), stored(2, 600, 605)])).toEqual([]);
  });

  it('reads ISO times, sorts by start and numbers from 1', () => {
    const rows = lapRows([stored(5, 300, 600), stored(4, 0, 300)]);
    expect(rows.map((row) => [row.index, row.startMs])).toEqual([
      [1, START],
      [2, START + 300_000],
    ]);
    expect(rows[0]).toMatchObject({
      durationSeconds: 300,
      distanceMeters: 1000,
      avgHeartRate: 150,
    });
  });

  it('treats zero or missing distance and heart rate as unknown', () => {
    const rows = lapRows([
      stored(0, 0, 300, { distance_meters: 0, avg_heart_rate: null }),
      stored(1, 300, 600),
    ]);
    expect(rows[0]?.distanceMeters).toBeNull();
    expect(rows[0]?.avgHeartRate).toBeNull();
  });

  it('drops unreadable laps and gives no table for a single lap', () => {
    expect(
      lapRows([stored(0, 0, 300), { ...stored(1, 300, 600), end_time: 'x' }])
    ).toEqual([]);
    expect(lapRows([stored(0, 0, 300)])).toEqual([]);
  });
});

describe('lapBands', () => {
  const laps = lapRows([stored(0, 0, 300), stored(1, 300, 600)]);

  it('places laps on a time axis in minutes', () => {
    const elapsed = [0, 150, 300, 450, 600];
    const minutes = elapsed.map((s) => s / 60);
    expect(lapBands(laps, START, elapsed, minutes)).toEqual([
      { index: 1, start: 0, end: 5 },
      { index: 2, start: 5, end: 10 },
    ]);
  });

  it('interpolates a boundary between points on a distance axis', () => {
    // Slower in the second half: 1.2 km by 200 s, 2 km at 600 s.
    const elapsed = [0, 200, 400, 600];
    const km = [0, 1.2, 1.6, 2];
    const bands = lapBands(laps, START, elapsed, km);
    expect(bands[0]?.end).toBeCloseTo(1.4, 5);
    expect(bands[1]).toMatchObject({ index: 2, end: 2 });
  });

  it('holds a lap outside the track at its end and drops an empty one', () => {
    const late = lapRows([stored(0, 0, 300), stored(1, 900, 1200)]);
    expect(lapBands(late, START, [0, 600], [0, 10])).toEqual([
      { index: 1, start: 0, end: 5 },
    ]);
  });

  it('is empty without a start time or enough points', () => {
    expect(lapBands(laps, null, [0, 600], [0, 10])).toEqual([]);
    expect(lapBands(laps, START, [0], [0])).toEqual([]);
  });
});

describe('lapAtTime', () => {
  const laps = lapRows([stored(0, 0, 300), stored(1, 300, 600)]);

  it('finds the lap a moment falls in', () => {
    expect(lapAtTime(laps, START + 299_000)?.index).toBe(1);
    expect(lapAtTime(laps, START + 300_000)?.index).toBe(2);
    expect(lapAtTime(laps, START + 600_000)).toBeNull();
  });
});
