import {
  buildActivityStreams,
  type ExerciseEntryHrZones,
  type GpsTrackPoint,
  type IndividualSessionResponse,
} from '@workspace/shared';
import {
  averageStreamSpeedMps,
  cardioSessionFromDiaryEntry,
  fallbackHeartRateZoneRows,
  gpsHeartRateSeries,
  combinedHeartRateZoneRows,
  heartRateZoneRows,
  paceSeriesFromDistance,
  paceSeriesFromTrack,
  projectRoute,
  routeRegion,
  usableRoutePoints,
  splitsFromTrack,
} from '../../src/utils/cardioSession';

const point = (lat: number, lon: number, t = '2026-09-20T12:00:00Z') =>
  ({ t, lat, lon }) as GpsTrackPoint;

describe('projectRoute', () => {
  it('fits the track in the box with padding and keeps its aspect', () => {
    const route = projectRoute(
      [point(0.001, 0.001), point(0.002, 0.001), point(0.002, 0.003)],
      200,
      100,
      10
    );
    expect(route).not.toBeNull();
    const coords = route!.d
      .split(' ')
      .map((part) => part.slice(1).split(',').map(Number));
    for (const [x, y] of coords) {
      expect(x).toBeGreaterThanOrEqual(10 - 0.1);
      expect(x).toBeLessThanOrEqual(190 + 0.1);
      expect(y).toBeGreaterThanOrEqual(10 - 0.1);
      expect(y).toBeLessThanOrEqual(90 + 0.1);
    }
    // North is up: the later, more northern point sits higher.
    expect(route!.end.y).toBeLessThan(route!.start.y);
  });

  it('ignores 0,0 fixes and needs two usable points', () => {
    expect(projectRoute([point(0, 0), point(51.5, -0.1)], 200, 100)).toBeNull();
    expect(projectRoute([], 200, 100)).toBeNull();
  });

  it('draws a track that never moves as a dot in the middle', () => {
    const route = projectRoute(
      [point(51.5, -0.1), point(51.5, -0.1)],
      200,
      100,
      10
    );
    expect(route!.start).toEqual({ x: 100, y: 50 });
  });
});

describe('usableRoutePoints', () => {
  it('drops 0,0 and non-finite fixes and keeps order', () => {
    expect(
      usableRoutePoints([
        point(0, 0),
        point(51.5, -0.1),
        point(Number.NaN, 1),
        point(51.6, -0.2),
      ])
    ).toEqual([point(51.5, -0.1), point(51.6, -0.2)]);
  });

  it('drops fixes off the globe', () => {
    expect(
      usableRoutePoints([
        point(91, 0.5),
        point(51.5, -0.1),
        point(51.6, 181),
        point(51.6, -0.2),
      ])
    ).toEqual([point(51.5, -0.1), point(51.6, -0.2)]);
  });

  it('thins a long track and keeps its last point', () => {
    const track = Array.from({ length: 4000 }, (_, i) =>
      point(51 + i / 10000, 0.5)
    );
    const kept = usableRoutePoints(track);
    expect(kept.length).toBeLessThanOrEqual(1500);
    expect(kept[kept.length - 1]).toBe(track[track.length - 1]);
  });
});

describe('routeRegion', () => {
  it('centers on the route with a margin around it', () => {
    expect(routeRegion([point(51.5, -0.2), point(51.6, -0.1)])).toEqual({
      latitude: expect.closeTo(51.55),
      longitude: expect.closeTo(-0.15),
      latitudeDelta: expect.closeTo(0.13),
      longitudeDelta: expect.closeTo(0.13),
    });
  });

  it('frames a route over the date line narrowly, not around the globe', () => {
    const region = routeRegion([point(-17, 179.9), point(-17.1, -179.9)]);
    // ±180 is the same meridian.
    expect(Math.abs(region?.longitude ?? 0)).toBeCloseTo(180);
    expect(region?.longitudeDelta).toBeCloseTo(0.26);
  });

  it('frames the shortest arc when the points spread over the globe', () => {
    // Both the plain and the date-line span are 340°; the points leave a
    // 150° gap between -160 and -10, so they fit in 210°, from -10 east
    // through 170 to -160.
    const region = routeRegion(
      [-170, -160, -10, 10, 20, 170].map((lon) => point(10, lon))
    );
    expect(region?.longitudeDelta).toBeCloseTo(210 * 1.3);
    expect(region?.longitude).toBeCloseTo(95);
  });

  it('keeps the spans under a full turn for a route around the globe', () => {
    // A 288° arc plus the margin would be 374°; at 360° the region's edges
    // are one meridian and the map cannot fit it.
    const region = routeRegion(
      [-144, -72, 0, 72, 144].map((lon) => point(lon / 2, lon))
    );
    expect(region?.longitudeDelta).toBeLessThan(360);
    expect(region?.latitudeDelta).toBeLessThan(180);
  });

  it("keeps an ordinary route's plain span", () => {
    const region = routeRegion([point(51.5, -0.2), point(51.6, 0.1)]);
    expect(region?.longitude).toBeCloseTo(-0.05);
    expect(region?.longitudeDelta).toBeCloseTo(0.39);
  });

  it('keeps some context around a track that barely moves', () => {
    const region = routeRegion([point(51.5, -0.1), point(51.5, -0.1)]);
    expect(region?.latitudeDelta).toBe(0.002);
    expect(region?.longitudeDelta).toBe(0.002);
  });

  it('needs two usable points', () => {
    expect(routeRegion([point(0, 0), point(51.5, -0.1)])).toBeNull();
  });
});

describe('gpsHeartRateSeries', () => {
  it('keeps trackpoints with heart rate, in time order', () => {
    const series = gpsHeartRateSeries([
      { ...point(1, 1, '2026-09-20T12:02:00Z'), hr: 150 },
      { ...point(1, 1, '2026-09-20T12:00:00Z'), hr: 120 },
      point(1, 1, '2026-09-20T12:01:00Z'),
    ]);
    expect(series.map((p) => [p.bpm, p.elapsedMinutes])).toEqual([
      [120, 0],
      [150, 2],
    ]);
  });
});

describe('heartRateZoneRows', () => {
  it('orders zones and gives each its share of the time', () => {
    const zone = (index: number, seconds: number) =>
      ({
        zone_index: index,
        zone_lower_bpm: 100 + index * 10,
        zone_upper_bpm: null,
        seconds_in_zone: seconds,
      }) as ExerciseEntryHrZones;
    expect(heartRateZoneRows([zone(2, 300), zone(1, 100)])).toEqual([
      {
        zone: 1,
        lowerBpm: 110,
        upperBpm: null,
        seconds: 100,
        share: 0.25,
        method: null,
      },
      {
        zone: 2,
        lowerBpm: 120,
        upperBpm: null,
        seconds: 300,
        share: 0.75,
        method: null,
      },
    ]);
  });

  it('carries the method the zones were stored with, and flags a mixed workout', () => {
    const stored = (
      index: number,
      method: ExerciseEntryHrZones['zone_method']
    ) =>
      ({
        zone_index: index,
        zone_lower_bpm: 100,
        zone_upper_bpm: null,
        seconds_in_zone: 60,
        zone_method: method,
      }) as ExerciseEntryHrZones;
    expect(heartRateZoneRows([stored(1, 'heart_rate_reserve')])[0].method).toBe(
      'heart_rate_reserve'
    );
    expect(
      combinedHeartRateZoneRows([
        [stored(1, 'percent_max')],
        [stored(1, 'custom')],
      ])[0].method
    ).toBe('mixed');
    expect(
      combinedHeartRateZoneRows([
        [stored(1, 'percent_max')],
        [stored(1, 'percent_max')],
      ])[0].method
    ).toBe('percent_max');
  });
});

describe('combinedHeartRateZoneRows', () => {
  const zone = (
    index: number,
    seconds: number,
    lower: number | null,
    upper: number | null = null
  ) =>
    ({
      zone_index: index,
      zone_lower_bpm: lower,
      zone_upper_bpm: upper,
      seconds_in_zone: seconds,
    }) as ExerciseEntryHrZones;

  it('adds each zone up across entries and shares the total between them', () => {
    expect(
      combinedHeartRateZoneRows([
        [zone(2, 300, 120, 140), zone(1, 100, 100, 120)],
        [zone(2, 500, null, null), zone(3, 100, 140, 160)],
      ])
    ).toEqual([
      {
        zone: 1,
        lowerBpm: 100,
        upperBpm: 120,
        seconds: 100,
        share: 0.1,
        method: null,
      },
      {
        zone: 2,
        lowerBpm: 120,
        upperBpm: 140,
        seconds: 800,
        share: 0.8,
        method: null,
      },
      {
        zone: 3,
        lowerBpm: 140,
        upperBpm: 160,
        seconds: 100,
        share: 0.1,
        method: null,
      },
    ]);
  });

  it('ignores negative seconds and is empty for no entries', () => {
    expect(combinedHeartRateZoneRows([[zone(1, -50, 100)]])).toEqual([
      {
        zone: 1,
        lowerBpm: 100,
        upperBpm: null,
        seconds: 0,
        share: 0,
        method: null,
      },
    ]);
    expect(combinedHeartRateZoneRows([])).toEqual([]);
  });
});

describe('fallbackHeartRateZoneRows', () => {
  const floors = [95, 114, 133, 152, 171];
  const t0 = Date.UTC(2026, 9, 1, 7, 0, 0);

  it('derives time-in-zone rows from heart-rate samples using the resolved floors', () => {
    const rows = fallbackHeartRateZoneRows(
      [
        { timestamp: t0, bpm: 120, elapsedMinutes: 0 },
        { timestamp: t0 + 60_000, bpm: 140, elapsedMinutes: 1 },
        { timestamp: t0 + 120_000, bpm: 145, elapsedMinutes: 2 },
        { timestamp: t0 + 180_000, bpm: 155, elapsedMinutes: 3 },
      ],
      floors
    );
    expect(rows).toEqual([
      {
        zone: 2,
        lowerBpm: 114,
        upperBpm: 132,
        seconds: 60,
        share: 1 / 3,
        method: null,
      },
      {
        zone: 3,
        lowerBpm: 133,
        upperBpm: 151,
        seconds: 120,
        share: 2 / 3,
        method: null,
      },
    ]);
  });

  it('returns empty for fewer than two valid samples or samples below zone 1', () => {
    expect(
      fallbackHeartRateZoneRows(
        [{ timestamp: t0, bpm: 130, elapsedMinutes: 0 }],
        floors
      )
    ).toEqual([]);
    expect(
      fallbackHeartRateZoneRows(
        [
          { timestamp: t0, bpm: 70, elapsedMinutes: 0 },
          { timestamp: t0 + 60_000, bpm: 80, elapsedMinutes: 1 },
        ],
        floors
      )
    ).toEqual([]);
  });
});

describe('cardioSessionFromDiaryEntry', () => {
  const entry = (
    overrides: Partial<IndividualSessionResponse> = {}
  ): IndividualSessionResponse =>
    ({
      type: 'individual',
      id: 'e1',
      name: 'Stair Climbing',
      entry_date: '2026-10-01',
      entry_time: '07:30:00',
      duration_minutes: 20,
      calories_burned: 150,
      avg_heart_rate: 128,
      distance: 2,
      source: 'apple_health',
      notes: null,
      category: null,
      sets: [],
      exercise_snapshot: null,
      ...overrides,
    }) as IndividualSessionResponse;

  it('maps a synced workout, converting distance to the display unit', () => {
    const item = cardioSessionFromDiaryEntry(entry(), 'miles');
    expect(item).toMatchObject({
      id: 'e1',
      exerciseName: 'Stair Climbing',
      entryDate: '2026-10-01',
      durationMinutes: 20,
      avgHeartRate: 128,
      distanceMeters: 2000,
    });
    expect(item!.distanceFormatted).toBeCloseTo(1.243, 2);
  });

  it('carries floors climbed and elevation gain so a stair workout shows them from the diary', () => {
    const item = cardioSessionFromDiaryEntry(
      entry({ floors_climbed: 56, elevation_gain_meters: 181.9 }),
      'km'
    );
    expect(item).toMatchObject({
      floorsClimbed: 56,
      elevationGainMeters: 181.9,
    });
  });

  it('carries the weather, reading a temperature that arrives as text', () => {
    const item = cardioSessionFromDiaryEntry(
      entry({
        weather_temp_celsius: '0.0' as unknown as number,
        weather_condition: 'Light rain',
      }),
      'km'
    );
    expect(item).toMatchObject({
      weatherTempCelsius: 0,
      weatherCondition: 'Light rain',
    });
  });

  it('leaves the weather temperature null when none was recorded', () => {
    for (const missing of [null, undefined, '']) {
      const item = cardioSessionFromDiaryEntry(
        entry({ weather_temp_celsius: missing as unknown as number }),
        'km'
      );
      expect(item?.weatherTempCelsius).toBeNull();
    }
  });

  it('reads floors and elevation that arrive as numeric strings', () => {
    // The diary entry is a raw database row; numeric columns come back as text.
    const item = cardioSessionFromDiaryEntry(
      entry({
        floors_climbed: '56' as unknown as number,
        elevation_gain_meters: '181.9056' as unknown as number,
      }),
      'km'
    );
    expect(item?.floorsClimbed).toBe(56);
    expect(item?.elevationGainMeters).toBeCloseTo(181.9056, 4);
  });

  it('leaves floors and elevation null when none were measured', () => {
    for (const overrides of [
      {},
      { floors_climbed: null, elevation_gain_meters: null },
      { floors_climbed: 0, elevation_gain_meters: 0 },
      { floors_climbed: 'n/a' as unknown as number },
    ]) {
      const item = cardioSessionFromDiaryEntry(entry(overrides), 'km');
      expect(item?.floorsClimbed).toBeNull();
      expect(item?.elevationGainMeters).toBeNull();
    }
  });

  it('leaves in-app entries on the basic screen', () => {
    for (const source of [
      'manual',
      'Manual',
      'sparky',
      'workout plan',
      null,
      undefined,
    ]) {
      expect(cardioSessionFromDiaryEntry(entry({ source }), 'km')).toBeNull();
    }
  });

  it('maps an in-app entry when the caller has found a route for it', () => {
    const item = cardioSessionFromDiaryEntry(
      entry({ source: 'Manual', name: 'Walking' }),
      'km',
      { allowInApp: true }
    );
    expect(item).toMatchObject({ id: 'e1', exerciseName: 'Walking' });
  });

  it('still refuses a strength session, even when in-app entries are allowed', () => {
    expect(
      cardioSessionFromDiaryEntry(
        entry({
          source: 'Manual',
          sets: [{ weight: 50, reps: 5 }] as IndividualSessionResponse['sets'],
        }),
        'km',
        { allowInApp: true }
      )
    ).toBeNull();
  });

  it('titles a nameless synced workout', () => {
    const item = cardioSessionFromDiaryEntry(
      entry({ name: null, category: null, exercise_snapshot: null }),
      'km'
    );
    expect(item?.exerciseName).toBe('Workout');
  });

  it('leaves strength sessions on the basic screen', () => {
    const sets = [{ weight: 50, reps: 8 }] as IndividualSessionResponse['sets'];
    expect(cardioSessionFromDiaryEntry(entry({ sets }), 'km')).toBeNull();
  });

  it('leaves a weight_reps snapshot with no sets on the basic screen', () => {
    const exercise_snapshot = {
      modality: 'weight_reps',
    } as IndividualSessionResponse['exercise_snapshot'];
    expect(
      cardioSessionFromDiaryEntry(entry({ sets: [], exercise_snapshot }), 'km')
    ).toBeNull();
  });

  it('carries the modality so a duration-only workout hides its route', () => {
    const exercise_snapshot = {
      modality: 'duration',
    } as IndividualSessionResponse['exercise_snapshot'];
    const item = cardioSessionFromDiaryEntry(
      entry({ sets: [], exercise_snapshot }),
      'km'
    );
    expect(item!.modality).toBe('duration');
  });

  it('computes avgPaceSecondsPerKm and formattedPace in metric and imperial', () => {
    const metric = cardioSessionFromDiaryEntry(
      entry({ distance: 5, duration_minutes: 25 }),
      'km'
    );
    expect(metric?.avgPaceSecondsPerKm).toBe(300);
    expect(metric?.formattedPace).toBe('5:00 /km');

    const imperial = cardioSessionFromDiaryEntry(
      entry({ distance: 5, duration_minutes: 25 }),
      'miles'
    );
    expect(imperial?.avgPaceSecondsPerKm).toBe(300);
    // 300 * 1.609344 = 482.8032 -> 8:02 /mi (matching server exerciseStatsService).
    expect(imperial?.formattedPace).toBe('8:02 /mi');
  });

  it('leaves pace null when distance or duration is missing or zero', () => {
    for (const overrides of [
      { distance: null, duration_minutes: 30 },
      { distance: 0, duration_minutes: 30 },
      { distance: 5, duration_minutes: 0 },
    ]) {
      const item = cardioSessionFromDiaryEntry(entry(overrides), 'km');
      expect(item?.avgPaceSecondsPerKm).toBeNull();
      expect(item?.formattedPace).toBeNull();
    }
  });

  it('forwards telemetry fields from the diary entry, including numeric strings', () => {
    const item = cardioSessionFromDiaryEntry(
      entry({
        moving_time_seconds: '1080' as unknown as number,
        avg_cadence: '172' as unknown as number,
        stride_length_cm: '104.3' as unknown as number,
        workout_effort: '7' as unknown as number,
        avg_speed_mps: '4.39' as unknown as number,
        max_speed_mps: '9.2' as unknown as number,
      }),
      'km'
    );
    expect(item).toMatchObject({
      movingDurationMinutes: 18,
      avgCadence: 172,
      strideLengthCm: 104.3,
      workoutEffort: 7,
      avgSpeedMps: 4.39,
      maxSpeedMps: 9.2,
    });
  });

  it('leaves invalid or zero forwarded telemetry fields null', () => {
    const item = cardioSessionFromDiaryEntry(
      entry({
        moving_time_seconds: 0,
        avg_cadence: 0,
        stride_length_cm: null,
        workout_effort: 11,
        avg_speed_mps: 0,
        max_speed_mps: -2,
      }),
      'km'
    );
    expect(item).toMatchObject({
      movingDurationMinutes: null,
      avgCadence: null,
      strideLengthCm: null,
      workoutEffort: null,
      avgSpeedMps: null,
      maxSpeedMps: null,
    });
  });
});

describe('averageStreamSpeedMps', () => {
  const t0 = Date.UTC(2026, 8, 26, 7, 0, 0);
  const at = (seconds: number, extra: Partial<GpsTrackPoint>) =>
    ({
      t: new Date(t0 + seconds * 1000).toISOString(),
      ...extra,
    }) as GpsTrackPoint;

  it('uses total distance over elapsed span when stream points carry distance', () => {
    // 10 min moving (3600 m) + 20 min stopped (still 3600 m) => 2.0 m/s.
    const track = [
      at(0, { dist: 0, speed: 6 }),
      at(300, { dist: 1800, speed: 6 }),
      at(600, { dist: 3600, speed: 0 }),
      at(1800, { dist: 3600, speed: 0 }),
    ];
    const streams = buildActivityStreams(track);
    expect(averageStreamSpeedMps(streams)).toBeCloseTo(2.0, 5);
  });

  it('weights speed-only tracks by elapsed time and includes 0-speed intervals', () => {
    // 10 min @ 6 m/s (every 10s: 0..590s) + 20 min @ 0 m/s (600..1800s) => 2.0 m/s.
    const track = Array.from({ length: 181 }, (_, i) =>
      at(i * 10, { speed: i < 60 ? 6 : 0 })
    );
    const streams = buildActivityStreams(track);
    expect(averageStreamSpeedMps(streams)).toBeCloseTo(2.0, 5);
  });

  it('counts pause gaps between speed runs as stopped time', () => {
    // 60 s @ 6 m/s (360 m), then 180 s pause (no samples), then 60 s @ 6 m/s (360 m) => 720 m / 300 s = 2.4 m/s.
    const track = [
      ...Array.from({ length: 7 }, (_, i) => at(i * 10, { speed: 6 })),
      ...Array.from({ length: 7 }, (_, i) => at(240 + i * 10, { speed: 6 })),
    ];
    const streams = buildActivityStreams(track);
    expect(averageStreamSpeedMps(streams)).toBeCloseTo(2.4, 5);
  });

  it('weights uneven sample intervals accurately and returns null for all-zero or empty streams', () => {
    // 20 s @ 6 m/s (120 m) + 30 s @ 0 m/s (0 m) => 120 / 50 = 2.4 m/s.
    const uneven = buildActivityStreams([
      at(0, { speed: 6 }),
      at(10, { speed: 6 }),
      at(20, { speed: 0 }),
      at(50, { speed: 0 }),
    ]);
    expect(averageStreamSpeedMps(uneven)).toBeCloseTo(2.4, 5);

    const stopped = buildActivityStreams([
      at(0, { speed: 0 }),
      at(60, { speed: 0 }),
    ]);
    expect(averageStreamSpeedMps(stopped)).toBeNull();
    expect(
      averageStreamSpeedMps({ points: [], durationSeconds: 0 })
    ).toBeNull();
  });

  it('uses rawDistanceSpan so bucketed 600-point tracks preserve exact pre-downsampling average speed', () => {
    // 2 samples in run 1 ((0s, 0m), (60s, 360m)), 120s pause, then 1 Hz from
    // (180s, 360m) through (780s, 3960m) => 603 samples downsampled to 600 buckets.
    // Bucket 0 stores last.meters (360 m), so falling back to bucketed points
    // would under-report 3600 / 780 (~16.6 km/h) instead of 3960 / 780 (~18.3 km/h).
    const track: GpsTrackPoint[] = [
      at(0, { dist: 0 }),
      at(60, { dist: 360 }),
      ...Array.from({ length: 601 }, (_, i) =>
        at(180 + i, { dist: 360 + i * 6 })
      ),
    ];
    const streams = buildActivityStreams(track);
    expect(streams.points.length).toBeLessThanOrEqual(600);
    expect(streams.rawDistanceSpan).toEqual({
      startElapsedSeconds: 0,
      endElapsedSeconds: 780,
      startMeters: 0,
      endMeters: 3960,
    });
    const avgSpeedMps = averageStreamSpeedMps(streams);
    expect(avgSpeedMps).toBeCloseTo(3960 / 780, 6);
    expect((avgSpeedMps! * 3.6).toFixed(1)).toBe('18.3');
  });

  it('falls back to point distance span when synthetic streams omit rawDistanceSpan', () => {
    expect(
      averageStreamSpeedMps({
        durationSeconds: 100,
        points: [
          {
            elapsedSeconds: 0,
            distanceMeters: 0,
            speed: null,
            gradeAdjustedSpeed: null,
            heartRate: null,
            elevation: null,
            cadence: null,
            power: null,
            lat: null,
            lon: null,
          },
          {
            elapsedSeconds: 100,
            distanceMeters: 500,
            speed: null,
            gradeAdjustedSpeed: null,
            heartRate: null,
            elevation: null,
            cadence: null,
            power: null,
            lat: null,
            lon: null,
          },
        ],
      })
    ).toBeCloseTo(5, 6);
  });
});

describe('paceSeriesFromTrack', () => {
  const T0 = Date.UTC(2026, 8, 26, 7, 0, 0);
  const at = (seconds: number, metersNorth: number, extra = {}) =>
    ({
      t: new Date(T0 + seconds * 1000).toISOString(),
      lat: 51.5 + metersNorth / 111_194.9,
      lon: -0.1,
      ...extra,
    }) as GpsTrackPoint;
  const KM = 1000;

  it('reads a steady pace along the distance', () => {
    // 4 m/s is 250 s per km.
    const track = Array.from({ length: 13 }, (_, i) => at(i * 10, i * 40));
    const series = paceSeriesFromTrack(track, KM);
    expect(series.length).toBeGreaterThan(0);
    for (const p of series) expect(p.paceSeconds).toBeCloseTo(250, 0);
    expect(series[series.length - 1].distance).toBeCloseTo(0.48, 2);
  });

  it('uses the points own distance when the track has it', () => {
    const track = [at(0, 0, { dist: 0 }), at(60, 0, { dist: 300 })];
    const [first] = paceSeriesFromTrack(track, KM);
    // 300 m in 60 s, whatever the coordinates say.
    expect(first.paceSeconds).toBeCloseTo(200, 5);
    expect(first.distance).toBeCloseTo(0.3, 5);
  });

  it('leaves out stretches where the person was standing still', () => {
    const track = [
      at(0, 0),
      at(30, 120),
      // Stopped for two minutes.
      at(60, 120),
      at(90, 120),
      at(120, 120),
      at(150, 120),
      at(180, 240),
    ];
    const series = paceSeriesFromTrack(track, KM);
    expect(series.every((p) => p.paceSeconds < 600)).toBe(true);
  });

  it('measures in miles when asked', () => {
    const track = [at(0, 0, { dist: 0 }), at(60, 0, { dist: 160.9344 })];
    const [first] = paceSeriesFromTrack(track, 1609.344);
    // 0.1 mile in a minute is ten minutes a mile.
    expect(first.paceSeconds).toBeCloseTo(600, 3);
  });

  it('gives nothing for too few or unusable points', () => {
    expect(paceSeriesFromTrack([at(0, 0)], KM)).toEqual([]);
    expect(paceSeriesFromTrack([at(0, 0), at(5, 10)], KM)).toEqual([]);
  });

  it('ignores an out-of-order point instead of adding its distance', () => {
    const track = [
      at(0, 0),
      at(40, 100),
      // Earlier, and a long way off. It must not move the distance along.
      at(10, 5000),
      at(80, 200),
    ];
    const series = paceSeriesFromTrack(track, KM);

    expect(series.length).toBeGreaterThan(0);
    expect(series[series.length - 1].distance).toBeLessThan(0.3);
  });

  it('thins a very long track', () => {
    const track = Array.from({ length: 5000 }, (_, i) => at(i * 31, i * 100));
    expect(paceSeriesFromTrack(track, KM).length).toBeLessThanOrEqual(402);
  });

  it('keeps the fastest reading when a long track is thinned', () => {
    const track = Array.from({ length: 800 }, (_, i) =>
      at(i * 31, i === 2 ? 800 : i * 80)
    );
    const series = paceSeriesFromTrack(track, KM);
    const best = Math.min(...series.map((point) => point.paceSeconds));

    expect(best).toBeLessThan(100);
  });

  it('bridges GPS legs across interleaved coordinate-free sensor points on mixed tracks', () => {
    const sensorOnly = (seconds: number, hr: number): GpsTrackPoint => ({
      t: new Date(T0 + seconds * 1000).toISOString(),
      hr,
    });
    // 4 m/s (250 s/km) outdoor run with leading and interleaved HR-only points
    // and no per-point `dist`.
    const gpsOnly = Array.from({ length: 13 }, (_, i) => at(i * 10, i * 40));
    const mixed: GpsTrackPoint[] = [sensorOnly(-5, 130)];
    for (let i = 0; i < gpsOnly.length; i++) {
      mixed.push(gpsOnly[i]);
      if (i < gpsOnly.length - 1) {
        mixed.push(sensorOnly(i * 10 + 5, 150 + i));
      }
    }

    const expected = paceSeriesFromTrack(gpsOnly, KM);
    const actual = paceSeriesFromTrack(mixed, KM);

    expect(actual).toEqual(expected);
    expect(actual.length).toBeGreaterThan(0);
    for (const p of actual) expect(p.paceSeconds).toBeCloseTo(250, 0);
    expect(actual[actual.length - 1].distance).toBeCloseTo(0.48, 2);

    // A track made only of coordinate-free sensor points without `dist` emits no pace points.
    expect(
      paceSeriesFromTrack([sensorOnly(0, 140), sensorOnly(60, 150)], KM)
    ).toEqual([]);
  });

  it('does not double-count distance when GPS fixes resume after a coordinate-free dist sample', () => {
    const distOnly = (seconds: number, dist: number): GpsTrackPoint => ({
      t: new Date(T0 + seconds * 1000).toISOString(),
      dist,
    });
    const hrOnly = (seconds: number, hr: number): GpsTrackPoint => ({
      t: new Date(T0 + seconds * 1000).toISOString(),
      hr,
    });

    // GPS at 0 s / 0 m, distance-only at 30 s / 120 m, then GPS at 60 s ~120 m
    // away without `dist` must retain ~0.12 km instead of double-counting to 0.24 km.
    const reconciled = paceSeriesFromTrack(
      [at(0, 0, { dist: 0 }), distOnly(30, 120), at(60, 120)],
      KM
    );
    expect(reconciled).toHaveLength(1);
    expect(reconciled[0].distance).toBeCloseTo(0.12, 2);
    expect(reconciled[0].paceSeconds).toBeCloseTo(250, 0);

    // Continuing GPS another 120 m at 90 s (with an interleaved HR-only sample)
    // advances cleanly from ~0.12 km to ~0.24 km at 250 s/km.
    const continued = paceSeriesFromTrack(
      [
        at(0, 0, { dist: 0 }),
        distOnly(30, 120),
        at(60, 120),
        hrOnly(75, 155),
        at(90, 240),
      ],
      KM
    );
    expect(continued).toHaveLength(2);
    expect(continued[0].distance).toBeCloseTo(0.12, 2);
    expect(continued[0].paceSeconds).toBeCloseTo(250, 0);
    expect(continued[1].distance).toBeCloseTo(0.24, 2);
    expect(continued[1].paceSeconds).toBeCloseTo(250, 0);

    // Continuous 4 m/s run where GPS resumes 240 m from the 0 s anchor after a
    // 30 s distance-only sample at 120 m reconciles against the anchor (~0.24 km,
    // not 0.36 km).
    const continuous = paceSeriesFromTrack(
      [at(0, 0, { dist: 0 }), distOnly(30, 120), at(60, 240), at(90, 360)],
      KM
    );
    expect(continuous).toHaveLength(3);
    expect(continuous[0].distance).toBeCloseTo(0.12, 2);
    expect(continuous[1].distance).toBeCloseTo(0.24, 2);
    expect(continuous[2].distance).toBeCloseTo(0.36, 2);
    for (const p of continuous) {
      expect(p.paceSeconds).toBeCloseTo(250, 0);
    }
  });

  it('rejects isolated GPS teleport outliers without inflating distance or emitting bogus pace', () => {
    // Exact outlier case: A (0 s, 0 m) -> B (10 s, ~5 km away) -> C (40 s, ~10 m from A),
    // all without `dist`. Without the speed cap, B inflates distance to ~10 km and
    // emits a bogus ~4 s/km pace point.
    expect(
      paceSeriesFromTrack([at(0, 0), at(10, 5000), at(40, 10)], KM)
    ).toEqual([]);

    // Continuing at 4 m/s from C confirms cumulative distance stayed ~10 m at C
    // (0.13 km at 70 s, 0.25 km at 100 s — not ~10.13 km).
    const continued = paceSeriesFromTrack(
      [at(0, 0), at(10, 5000), at(40, 10), at(70, 130), at(100, 250)],
      KM
    );
    expect(continued).toHaveLength(2);
    expect(continued[0].distance).toBeCloseTo(0.13, 2);
    expect(continued[0].paceSeconds).toBeCloseTo(250, 0);
    expect(continued[1].distance).toBeCloseTo(0.25, 2);
    expect(continued[1].paceSeconds).toBeCloseTo(250, 0);

    // Running 4 m/s across an isolated 5 km spike measures C directly from A.
    const steadyAcrossSpike = paceSeriesFromTrack(
      [at(0, 0), at(10, 5000), at(40, 160)],
      KM
    );
    expect(steadyAcrossSpike).toHaveLength(1);
    expect(steadyAcrossSpike[0].distance).toBeCloseTo(0.16, 2);
    expect(steadyAcrossSpike[0].paceSeconds).toBeCloseTo(250, 0);

    // A trailing teleport spike at the end of a track is also ignored.
    expect(
      paceSeriesFromTrack([at(0, 0), at(20, 80), at(35, 5000)], KM)
    ).toEqual([]);
  });

  it('resets the GPS baseline and pace window across a pause gap (> 60 s) without dist', () => {
    // 40 s at 4 m/s (160 m), 120 s pause displaced 500 m north, then 30 s at 4 m/s (120 m).
    const track = [
      at(0, 0),
      at(10, 40),
      at(20, 80),
      at(30, 120),
      at(40, 160),
      at(160, 660),
      at(170, 700),
      at(180, 740),
      at(190, 780),
    ];

    const series = paceSeriesFromTrack(track, KM);
    expect(series).toHaveLength(2);
    expect(series[0].distance).toBeCloseTo(0.12, 2);
    expect(series[0].paceSeconds).toBeCloseTo(250, 0);
    // 160 m before pause + 120 m after pause = 280 m (500 m pause displacement excluded,
    // and no slow pace point averaged across the pause gap).
    expect(series[1].distance).toBeCloseTo(0.28, 2);
    expect(series[1].paceSeconds).toBeCloseTo(250, 0);
  });

  it('recovers cleanly from a cold-start GPS glitch without inflating distance', () => {
    const track = [at(0, 5000), at(10, 0), at(20, 40), at(30, 80), at(40, 120)];

    const series = paceSeriesFromTrack(track, KM);
    expect(series).toHaveLength(1);
    expect(series[0].distance).toBeCloseTo(0.12, 2);
    expect(series[0].paceSeconds).toBeCloseTo(250, 0);
  });

  it('preserves pace when a GPS-only fix arrives after > 60 s of coordinate-free dist samples', () => {
    const distOnly = (seconds: number, dist: number): GpsTrackPoint => ({
      t: new Date(T0 + seconds * 1000).toISOString(),
      dist,
    });
    // Continuous 4 m/s run: GPS+dist at 0 s, distance-only every 10 s through
    // 70 s, GPS-only at 80 s (> 60 s since last GPS fix), then distance-only
    // through 120 s. Must not stamp the 70 s distance onto 80 s and inflate
    // the next pace window to ~187.5 s/km.
    const track: GpsTrackPoint[] = [
      at(0, 0, { dist: 0 }),
      distOnly(10, 40),
      distOnly(20, 80),
      distOnly(30, 120),
      distOnly(40, 160),
      distOnly(50, 200),
      distOnly(60, 240),
      distOnly(70, 280),
      at(80, 320),
      distOnly(90, 360),
      distOnly(100, 400),
      distOnly(110, 440),
      distOnly(120, 480),
    ];

    const series = paceSeriesFromTrack(track, KM);
    expect(series).toHaveLength(4);
    expect(series.map((p) => Number(p.distance.toFixed(2)))).toEqual([
      0.12, 0.24, 0.36, 0.48,
    ]);
    for (const p of series) {
      expect(p.paceSeconds).toBeCloseTo(250, 0);
    }
  });

  it('keeps the pace window across > 60 s gaps carrying measured dist movement while resetting stationary gaps', () => {
    const distOnly = (seconds: number, dist: number): GpsTrackPoint => ({
      t: new Date(T0 + seconds * 1000).toISOString(),
      dist,
    });

    // Coordinate-free `dist` readings spaced 120 s apart with real movement
    // must emit pace points instead of resetting the window on every point.
    const sparse = paceSeriesFromTrack(
      [distOnly(0, 0), distOnly(120, 480), distOnly(240, 960)],
      KM
    );
    expect(sparse).toHaveLength(2);
    expect(sparse[0].distance).toBeCloseTo(0.48, 2);
    expect(sparse[0].paceSeconds).toBeCloseTo(250, 0);
    expect(sparse[1].distance).toBeCloseTo(0.96, 2);
    expect(sparse[1].paceSeconds).toBeCloseTo(250, 0);

    // A > 60 s gap with no measured movement (`dist === running`) still resets
    // the pace window so standing-still time is excluded from the next stretch.
    const stationaryGap = paceSeriesFromTrack(
      [
        distOnly(0, 0),
        distOnly(30, 120),
        distOnly(150, 120),
        distOnly(180, 240),
      ],
      KM
    );
    expect(stationaryGap).toHaveLength(2);
    expect(stationaryGap[0].distance).toBeCloseTo(0.12, 2);
    expect(stationaryGap[0].paceSeconds).toBeCloseTo(250, 0);
    expect(stationaryGap[1].distance).toBeCloseTo(0.24, 2);
    expect(stationaryGap[1].paceSeconds).toBeCloseTo(250, 0);
  });

  it('validates GPS coordinates before a dist-carrying point overwrites the GPS anchor', () => {
    const metersEastLon = (metersEast: number) =>
      -0.1 + metersEast / (111_194.9 * Math.cos((51.5 * Math.PI) / 180));

    // Positioned point with valid `dist: 120` jumps 100 m east in 1 s (100 m/s
    // > 45 m/s), followed 10 s later by a `dist`-free fix 10 m ahead of the
    // prior valid fix. Rejecting the off-route coordinate keeps distance ~130 m
    // rather than inflating it to ~220 m.
    const offRoute100m = paceSeriesFromTrack(
      [
        at(0, 0, { dist: 0 }),
        at(20, 120, { dist: 120 }),
        { ...at(21, 120, { dist: 120 }), lon: metersEastLon(100) },
        at(31, 130),
      ],
      KM
    );
    expect(offRoute100m).toHaveLength(1);
    expect(offRoute100m[0].distance).toBeCloseTo(0.13, 2);
    expect(offRoute100m[0].paceSeconds).toBeCloseTo(31 / 0.13, 0);

    // An isolated 5 km teleport carrying valid `dist` preserves authoritative
    // `dist` without corrupting the anchor for the next `dist`-free fix.
    const isolatedSpikeWithDist = paceSeriesFromTrack(
      [at(0, 0, { dist: 0 }), at(10, 5000, { dist: 40 }), at(40, 160)],
      KM
    );
    expect(isolatedSpikeWithDist).toHaveLength(1);
    expect(isolatedSpikeWithDist[0].distance).toBeCloseTo(0.16, 2);
    expect(isolatedSpikeWithDist[0].paceSeconds).toBeCloseTo(250, 0);

    // A confirmed cold-start GPS recovery carrying `dist` still updates the
    // anchor cleanly for subsequent `dist`-free fixes.
    const coldStartWithDist = paceSeriesFromTrack(
      [
        at(0, 5000, { dist: 0 }),
        at(10, 0, { dist: 40 }),
        at(20, 40),
        at(40, 120),
      ],
      KM
    );
    expect(coldStartWithDist).toHaveLength(1);
    expect(coldStartWithDist[0].distance).toBeCloseTo(0.16, 2);
    expect(coldStartWithDist[0].paceSeconds).toBeCloseTo(250, 0);

    // A trailing speed-cap outlier carrying valid `dist` keeps the measured
    // distance without throwing or perturbing earlier windows.
    const trailingWithDist = paceSeriesFromTrack(
      [
        at(0, 0, { dist: 0 }),
        at(30, 120, { dist: 120 }),
        at(31, 5000, { dist: 124 }),
      ],
      KM
    );
    expect(trailingWithDist).toHaveLength(1);
    expect(trailingWithDist[0].distance).toBeCloseTo(0.12, 2);
    expect(trailingWithDist[0].paceSeconds).toBeCloseTo(250, 0);
  });

  it('resets pace windows cleanly across detached GPS-derived and measured dist provenance transitions', () => {
    const distOnly = (seconds: number, dist: number): GpsTrackPoint => ({
      t: new Date(T0 + seconds * 1000).toISOString(),
      dist,
    });

    // Exact provenance-transition case: GPS+dist at 0 s/0 m, dist-only every
    // 10 s through 70 s/280 m, GPS-only at 80 s/320 m and 90 s/360 m, then
    // dist-only through 120 s/480 m. Must not emit bogus 375 s/km or 187.5 s/km
    // spikes across either provenance transition.
    const shortDerivedStretch = paceSeriesFromTrack(
      [
        at(0, 0, { dist: 0 }),
        distOnly(10, 40),
        distOnly(20, 80),
        distOnly(30, 120),
        distOnly(40, 160),
        distOnly(50, 200),
        distOnly(60, 240),
        distOnly(70, 280),
        at(80, 320),
        at(90, 360),
        distOnly(100, 400),
        distOnly(110, 440),
        distOnly(120, 480),
      ],
      KM
    );
    expect(shortDerivedStretch).toHaveLength(2);
    expect(
      shortDerivedStretch.map((p) => Number(p.distance.toFixed(2)))
    ).toEqual([0.12, 0.24]);
    for (const p of shortDerivedStretch) {
      expect(p.paceSeconds).toBeCloseTo(250, 0);
    }

    // Longer detached GPS-only stretch (80..110 s) followed by resumed dist-only
    // stretch (120..150 s) emits steady 250 s/km points in both regimes without
    // cross-provenance distortion.
    const extendedMixed = paceSeriesFromTrack(
      [
        at(0, 0, { dist: 0 }),
        distOnly(10, 40),
        distOnly(20, 80),
        distOnly(30, 120),
        distOnly(40, 160),
        distOnly(50, 200),
        distOnly(60, 240),
        distOnly(70, 280),
        at(80, 320),
        at(90, 360),
        at(100, 400),
        at(110, 440),
        distOnly(120, 480),
        distOnly(130, 520),
        distOnly(140, 560),
        distOnly(150, 600),
      ],
      KM
    );
    expect(extendedMixed).toHaveLength(4);
    for (const p of extendedMixed) {
      expect(p.paceSeconds).toBeCloseTo(250, 0);
    }

    // Interleaved dist-only at 90 s right after a blackout GPS anchor at 80 s
    // still keeps the GPS baseline detached when GPS-only fixes resume at 100 s.
    const interleavedAfterBlackout = paceSeriesFromTrack(
      [
        at(0, 0, { dist: 0 }),
        distOnly(10, 40),
        distOnly(20, 80),
        distOnly(30, 120),
        distOnly(40, 160),
        distOnly(50, 200),
        distOnly(60, 240),
        distOnly(70, 280),
        at(80, 320),
        distOnly(90, 360),
        at(100, 400),
        at(110, 440),
        at(120, 480),
        at(130, 520),
        distOnly(140, 560),
        distOnly(150, 600),
        distOnly(160, 640),
        distOnly(170, 680),
      ],
      KM
    );
    expect(interleavedAfterBlackout).toHaveLength(5);
    for (const p of interleavedAfterBlackout) {
      expect(p.paceSeconds).toBeCloseTo(250, 0);
    }

    // First GPS fixes arriving mid-track after initial coordinate-free dist
    // samples also reset cleanly at both transitions.
    const lateFirstGps = paceSeriesFromTrack(
      [
        distOnly(0, 0),
        distOnly(10, 40),
        distOnly(20, 80),
        distOnly(30, 120),
        at(40, 160),
        at(50, 200),
        at(60, 240),
        at(70, 280),
        distOnly(80, 320),
        distOnly(90, 360),
        distOnly(100, 400),
        distOnly(110, 440),
      ],
      KM
    );
    expect(lateFirstGps).toHaveLength(3);
    for (const p of lateFirstGps) {
      expect(p.paceSeconds).toBeCloseTo(250, 0);
    }
  });
});

describe('paceSeriesFromDistance', () => {
  test('turns distance against active time into pace per unit', () => {
    // 3 m/s = 5:33 per km.
    const rows = Array.from({ length: 25 }, (_, i) => [i * 10, i * 10 * 3]);
    const series = paceSeriesFromDistance(rows, 1000);
    expect(series.length).toBeGreaterThan(0);
    expect(series[0].paceSeconds).toBeCloseTo(1000 / 3, 0);
    expect(series[series.length - 1].distance).toBeCloseTo(0.72, 2);
  });

  test('needs two readings and leaves out standing still', () => {
    expect(paceSeriesFromDistance([[0, 0]], 1000)).toEqual([]);
    expect(
      paceSeriesFromDistance(
        [
          [0, 100],
          [180, 100],
        ],
        1000
      )
    ).toEqual([]);
  });

  test('does not read a pace from less than two minutes of an estimated distance', () => {
    const rows = Array.from({ length: 12 }, (_, i) => [i * 10, i * 10 * 3]);
    expect(paceSeriesFromDistance(rows, 1000)).toEqual([]);
  });

  test('keeps late-arriving rows from reading as a fast stretch', () => {
    // A steady 12:00 per mile (2.2352 m/s). The pedometer delivers in batches,
    // so three rows in four are stamped on arrival but hold the distance as of
    // 6 s earlier. In 30 s windows that reads about 10:00 per mile; in
    // two-minute windows it stays at 12:00.
    const mps = 1609.344 / 720;
    const rows = Array.from({ length: 181 }, (_, i) => {
      const at = i * 10;
      const lag = i % 4 === 0 ? 0 : 6;
      return [at, Math.max(0, at - lag) * mps];
    });
    const best = Math.min(
      ...paceSeriesFromDistance(rows, 1609.344).map((p) => p.paceSeconds)
    );
    expect(best).toBeGreaterThan(720 * 0.97);
    expect(best).toBeLessThan(720 * 1.03);
  });

  test('still shows a genuinely faster stretch', () => {
    // 10 minutes at 12:00 per mile then 10 minutes at 9:00 per mile.
    const slow = 1609.344 / 720;
    const fast = 1609.344 / 540;
    const rows = Array.from({ length: 121 }, (_, i) => {
      const at = i * 10;
      const meters = at <= 600 ? at * slow : 600 * slow + (at - 600) * fast;
      return [at, meters];
    });
    const best = Math.min(
      ...paceSeriesFromDistance(rows, 1609.344).map((p) => p.paceSeconds)
    );
    expect(best).toBeCloseTo(540, 0);
  });
});

describe('splitsFromTrack', () => {
  const track = (count: number, metersPerStep = 20, alt = false) =>
    Array.from({ length: count }, (_, i) => ({
      t: new Date(Date.UTC(2026, 9, 6, 10, 0, i * 5)).toISOString(),
      lat: 51.5 + (i * metersPerStep) / 111_195,
      lon: -0.12,
      ...(alt ? { alt: 100 + i } : {}),
    }));

  it('cuts a stored track into kilometres with pace, climb and heart rate', () => {
    const points = track(120, 20, true);
    const t0 = Date.UTC(2026, 9, 6, 10, 0, 0);
    const splits = splitsFromTrack(points, 1000, [
      { timestamp: t0 + 60_000, bpm: 150 },
    ]);
    expect(splits.length).toBeGreaterThanOrEqual(2);
    expect(splits[0].partial).toBe(false);
    expect(splits[0].durationSeconds).toBeCloseTo(250, 0);
    expect(splits[0].elevationChangeMeters).toBeGreaterThan(0);
    expect(splits[0].avgHeartRate).toBe(150);
    expect(splits[1].avgHeartRate).toBeNull();
  });

  it('returns nothing for a track too short to split', () => {
    expect(splitsFromTrack(track(1), 1000)).toEqual([]);
  });

  it('skips repeated and out-of-order timestamps', () => {
    const points = track(60, 20);
    const shuffled = [points[0], points[0], ...points.slice(1)];
    expect(splitsFromTrack(shuffled, 1000)).toEqual(
      splitsFromTrack(points, 1000)
    );
  });
});
