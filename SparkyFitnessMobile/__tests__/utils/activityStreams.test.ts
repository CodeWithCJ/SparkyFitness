import {
  activityStreamPace,
  buildActivityStreams,
  withHeartRateSamples,
  type ActivityTrackSample,
} from '@workspace/shared';

const START = Date.parse('2026-12-01T07:00:00Z');
const at = (seconds: number) => new Date(START + seconds * 1000).toISOString();

/** A steady run: one sample a second at 3 m/s with every field filled. */
function steadyRun(
  seconds: number,
  extra: Partial<ActivityTrackSample> = {}
): ActivityTrackSample[] {
  return Array.from({ length: seconds + 1 }, (_, i) => ({
    t: at(i),
    dist: i * 3,
    speed: 3,
    hr: 140 + (i % 10),
    alt: 100 + i / 10,
    cad: 170,
    power: 250,
    ...extra,
  }));
}

describe('buildActivityStreams', () => {
  it('returns nothing for fewer than two usable samples', () => {
    expect(buildActivityStreams([]).points).toEqual([]);
    expect(
      buildActivityStreams([{ t: at(0), hr: 120 }, { t: 'not a date' }])
    ).toEqual({
      points: [],
      available: [],
      durationSeconds: 0,
      startTime: null,
      ranges: {},
      rawDistanceSpan: null,
    });
  });

  it('keeps one point per sample on a short track and lists every metric', () => {
    const streams = buildActivityStreams(steadyRun(120));
    expect(streams.points).toHaveLength(121);
    expect(streams.durationSeconds).toBe(120);
    expect(streams.available).toEqual([
      'pace',
      'heartRate',
      'elevation',
      'cadence',
      'power',
    ]);
    expect(streams.points[10]).toMatchObject({
      elapsedSeconds: 10,
      distanceMeters: 30,
      speed: 3,
      heartRate: 140,
      cadence: 170,
      power: 250,
    });
  });

  it("records the start time and each point's position", () => {
    const streams = buildActivityStreams([
      { t: at(0), lat: 51, lon: 0 },
      { t: at(1), hr: 120 },
      { t: at(2), lat: 51.001, lon: 0.001 },
    ]);
    expect(streams.startTime).toBe(START);
    expect(streams.points.map((p) => [p.lat, p.lon])).toEqual([
      [51, 0],
      [null, null],
      [51.001, 0.001],
    ]);
  });

  it('keeps the last position in a bucket', () => {
    const track = steadyRun(1200).map((sample, i) => ({
      ...sample,
      lat: 51 + i / 100000,
      lon: 0,
    }));
    const { points } = buildActivityStreams(track, { maxPoints: 100 });
    // 1200 s in 100 buckets: the first bucket holds seconds 0-11.
    expect(points[0]?.lat).toBeCloseTo(51 + 11 / 100000, 8);
  });

  it('sorts samples and drops repeated instants', () => {
    const streams = buildActivityStreams([
      { t: at(2), hr: 130 },
      { t: at(0), hr: 110 },
      { t: at(1), hr: 120 },
      { t: at(1), hr: 999 },
    ]);
    expect(streams.points.map((p) => p.heartRate)).toEqual([110, 120, 130]);
  });

  it('leaves missing readings null instead of zero', () => {
    const streams = buildActivityStreams([
      { t: at(0), hr: 120 },
      { t: at(1), hr: null },
      { t: at(2), hr: 0 },
      { t: at(3), hr: 125 },
    ]);
    expect(streams.points.map((p) => p.heartRate)).toEqual([
      120,
      null,
      null,
      125,
    ]);
    expect(streams.points.every((p) => p.elevation === null)).toBe(true);
    expect(streams.available).toEqual(['heartRate']);
  });

  it('breaks every line across a stop longer than a minute', () => {
    const track: ActivityTrackSample[] = [
      { t: at(0), hr: 120, dist: 0 },
      { t: at(1), hr: 121, dist: 3 },
      { t: at(301), hr: 100, dist: 3 },
      { t: at(302), hr: 101, dist: 6 },
    ];
    const { points } = buildActivityStreams(track);
    expect(points).toHaveLength(5);
    expect(points[2]).toEqual({
      elapsedSeconds: 151,
      distanceMeters: 3,
      speed: null,
      gradeAdjustedSpeed: null,
      heartRate: null,
      elevation: null,
      cadence: null,
      power: null,
      lat: null,
      lon: null,
    });
  });

  it('averages a long track into at most maxPoints buckets', () => {
    const { points, available } = buildActivityStreams(steadyRun(3600), {
      maxPoints: 600,
    });
    expect(points.length).toBeLessThanOrEqual(600);
    expect(points.length).toBeGreaterThan(590);
    expect(points[0]?.speed).toBe(3);
    // Heart rate cycles 140-149 every ten seconds, so a six-second bucket
    // averages to somewhere in that band.
    for (const point of points) {
      expect(point.heartRate).toBeGreaterThanOrEqual(140);
      expect(point.heartRate).toBeLessThanOrEqual(149);
    }
    expect(available).toContain('power');
  });

  it('works out speed from positions when the track has no speed or distance', () => {
    // 0.0001° of latitude is about 11.1 m; one step every 5 s is ~2.2 m/s.
    const track: ActivityTrackSample[] = Array.from({ length: 20 }, (_, i) => ({
      t: at(i * 5),
      lat: 51 + i * 0.0001,
      lon: 0,
    }));
    const { points, available } = buildActivityStreams(track);
    expect(points[0]?.speed).toBeNull();
    expect(points[0]?.distanceMeters).toBe(0);
    expect(points[10]?.speed).toBeCloseTo(2.22, 1);
    expect(points[19]?.distanceMeters).toBeCloseTo(19 * 11.12, 0);
    expect(available).toEqual(['pace']);
  });

  it('derives no speed until the track covers the smoothing window', () => {
    // 10 m in the first second would read as 10 m/s without a minimum window.
    const track: ActivityTrackSample[] = Array.from({ length: 40 }, (_, i) => ({
      t: at(i),
      lat: 51 + (i === 0 ? 0 : 0.0001 + (i - 1) * 0.00003),
      lon: 0,
    }));
    const { points } = buildActivityStreams(track);
    expect(points.slice(0, 30).every((p) => p.speed === null)).toBe(true);
    expect(points[35]?.speed).not.toBeNull();
  });

  it('keeps the rows within maxPoints when the track has stops', () => {
    const track: ActivityTrackSample[] = [];
    for (let block = 0; block < 5; block++) {
      for (let i = 0; i < 400; i++) {
        track.push({ t: at(block * 1000 + i), hr: 140 });
      }
    }
    const { points } = buildActivityStreams(track, { maxPoints: 100 });
    expect(points.length).toBeLessThanOrEqual(100);
  });

  it('never derives speed across a stop', () => {
    const track: ActivityTrackSample[] = [];
    for (let i = 0; i <= 40; i++) {
      track.push({ t: at(i), lat: 51 + i * 0.00003, lon: 0 });
    }
    // A 61 s stop, then movement resumes.
    for (let i = 0; i <= 40; i++) {
      track.push({ t: at(101 + i), lat: 51 + (40 + i) * 0.00003, lon: 0 });
    }
    const { points } = buildActivityStreams(track);
    const resumed = points.filter(
      (p) => p.elapsedSeconds > 101 && p.elapsedSeconds < 131
    );
    expect(resumed.length).toBeGreaterThan(0);
    expect(resumed.every((p) => p.speed === null)).toBe(true);
  });

  it('keeps the rows within maxPoints when stops use up the budget', () => {
    const track: ActivityTrackSample[] = [
      { t: at(0), hr: 120 },
      { t: at(61), hr: 121 },
      { t: at(122), hr: 122 },
    ];
    expect(
      buildActivityStreams(track, { maxPoints: 4 }).points.length
    ).toBeLessThanOrEqual(4);
    expect(
      buildActivityStreams(
        [
          { t: at(0), hr: 120 },
          { t: at(61), hr: 121 },
        ],
        { maxPoints: 2 }
      ).points.length
    ).toBeLessThanOrEqual(2);
    const sparse = Array.from({ length: 301 }, (_, i) => ({
      t: at(i * 61),
      hr: 130,
    }));
    expect(buildActivityStreams(sparse).points.length).toBeLessThanOrEqual(600);
  });

  it('leaves out a flat track, all-zero cadence and power', () => {
    const { available } = buildActivityStreams(
      steadyRun(60, { alt: 12, cad: 0, power: 0 })
    );
    expect(available).toEqual(['pace', 'heartRate']);
  });
});

describe('activityStreamPace', () => {
  it('turns speed into seconds per unit', () => {
    expect(activityStreamPace(4, 1000)).toBe(250);
    expect(activityStreamPace(4, 1609.344)).toBeCloseTo(402.3, 1);
  });

  it('is null when standing still or slower than an hour per unit', () => {
    expect(activityStreamPace(null, 1000)).toBeNull();
    expect(activityStreamPace(0, 1000)).toBeNull();
    expect(activityStreamPace(0.2, 1000)).toBeNull();
  });
});

describe('ranges', () => {
  it('reads the raw samples, so a short peak survives the buckets', () => {
    // An hour at 200 W with one 2-second 900 W sprint.
    const track = steadyRun(3600).map((sample, i) => ({
      ...sample,
      power: i === 1800 || i === 1801 ? 900 : 200,
    }));
    const { points, ranges } = buildActivityStreams(track, { maxPoints: 600 });
    const bucketPeak = Math.max(...points.map((p) => p.power ?? 0));
    expect(bucketPeak).toBeLessThan(900);
    expect(ranges.power?.max).toBe(900);
    expect(ranges.power?.min).toBe(200);
  });

  it('ignores gaps and leaves out metrics the track lacks', () => {
    const { ranges } = buildActivityStreams([
      { t: at(0), power: 100 },
      { t: at(1), power: null },
      { t: at(2), power: 300 },
    ]);
    expect(ranges).toEqual({ power: { min: 100, max: 300, average: 200 } });
  });
});

describe('withHeartRateSamples', () => {
  const samples = [
    { timestamp: START, bpm: 120 },
    { timestamp: START + 10_000, bpm: 130 },
    { timestamp: START + 300_000, bpm: 160 },
  ];

  it('fills a track without heart rate from the nearest stored reading', () => {
    const track = [
      { t: at(0), dist: 0 },
      { t: at(8), dist: 24 },
      { t: at(100), dist: 300 },
    ];
    expect(withHeartRateSamples(track, samples).map((p) => p.hr)).toEqual([
      120,
      130,
      // 90 s from any reading: left without.
      undefined,
    ]);
  });

  it('keeps a track that has its own heart rate', () => {
    const track = steadyRun(60);
    expect(withHeartRateSamples(track, samples)).toBe(track);
  });

  it('makes the readings the track when there is none', () => {
    const streams = buildActivityStreams(withHeartRateSamples([], samples));
    expect(streams.available).toEqual(['heartRate']);
    expect(streams.startTime).toBe(START);
  });
});
