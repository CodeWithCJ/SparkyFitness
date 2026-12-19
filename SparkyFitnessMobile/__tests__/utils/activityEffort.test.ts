import {
  activityStreamGrades,
  averageGradeAdjustedSpeed,
  buildActivityStreams,
  gradeCostFactor,
  heartRateDrift,
  type ActivityStreamPoint,
  type ActivityTrackSample,
} from '@workspace/shared';

const START = Date.parse('2026-12-01T07:00:00Z');
const at = (seconds: number) => new Date(START + seconds * 1000).toISOString();

/** One sample a second at `speed` m/s, climbing `grade` (rise over run). */
function track(
  seconds: number,
  {
    speed = 3,
    grade = 0,
    hr = () => 150,
  }: { speed?: number; grade?: number; hr?: (i: number) => number } = {}
): ActivityTrackSample[] {
  return Array.from({ length: seconds + 1 }, (_, i) => ({
    t: at(i),
    dist: i * speed,
    speed,
    alt: 100 + i * speed * grade,
    hr: hr(i),
  }));
}

function point(
  elapsedSeconds: number,
  fields: Partial<ActivityStreamPoint> = {}
): ActivityStreamPoint {
  return {
    elapsedSeconds,
    distanceMeters: elapsedSeconds * 3,
    speed: 3,
    gradeAdjustedSpeed: null,
    heartRate: 150,
    elevation: 100,
    cadence: null,
    power: null,
    lat: null,
    lon: null,
    ...fields,
  };
}

describe('gradeCostFactor', () => {
  it('is 1 on the flat, more uphill and less on a gentle descent', () => {
    expect(gradeCostFactor(0)).toBe(1);
    expect(gradeCostFactor(0.1)).toBeCloseTo(1.66, 2);
    expect(gradeCostFactor(-0.05)).toBeLessThan(1);
    expect(gradeCostFactor(-0.05)).toBeGreaterThan(gradeCostFactor(-0.1));
  });

  it('caps the grade, since steeper readings are mostly GPS noise', () => {
    expect(gradeCostFactor(0.6)).toBe(gradeCostFactor(0.25));
    expect(gradeCostFactor(-0.6)).toBe(gradeCostFactor(-0.25));
  });
});

describe('activityStreamGrades', () => {
  it('measures a steady climb', () => {
    const { points } = buildActivityStreams(track(300, { grade: 0.05 }));
    const grades = activityStreamGrades(points);
    expect(grades[150]).toBeCloseTo(0.05, 5);
    // The ends still have enough track on one side.
    expect(grades[0]).toBeCloseTo(0.05, 5);
  });

  it('gives no grade without height, or with too little track around', () => {
    expect(
      activityStreamGrades([
        point(0, { elevation: null }),
        point(1, { elevation: null }),
      ])
    ).toEqual([null, null]);
    expect(activityStreamGrades([point(0), point(1)])).toEqual([null, null]);
  });

  it('does not measure across a stop', () => {
    const grades = activityStreamGrades([
      point(0, { distanceMeters: 0, elevation: 100 }),
      point(10, { distanceMeters: 10, elevation: 101 }),
      point(40, { distanceMeters: 10, elevation: null }),
      point(70, { distanceMeters: 10, elevation: 140 }),
      point(80, { distanceMeters: 20, elevation: 141 }),
    ]);
    expect(grades).toEqual([null, null, null, null, null]);
  });
});

describe('grade-adjusted pace in buildActivityStreams', () => {
  it('is only filled when asked for', () => {
    const hill = track(600, { grade: 0.05 });
    const plain = buildActivityStreams(hill);
    expect(plain.points.every((p) => p.gradeAdjustedSpeed == null)).toBe(true);
    expect(plain.available).not.toContain('gradeAdjustedPace');

    const adjusted = buildActivityStreams(hill, { gradeAdjust: true });
    expect(adjusted.available).toEqual([
      'pace',
      'gradeAdjustedPace',
      'heartRate',
      'elevation',
    ]);
    // Uphill, the same speed is worth a faster flat pace.
    expect(adjusted.points[300]?.gradeAdjustedSpeed).toBeCloseTo(
      3 * gradeCostFactor(0.05),
      5
    );
  });

  it('is left out on flat ground, where it is the pace line again', () => {
    const { available } = buildActivityStreams(track(600), {
      gradeAdjust: true,
    });
    expect(available).not.toContain('gradeAdjustedPace');
  });

  it('averages over moving time', () => {
    const { points } = buildActivityStreams(track(600, { grade: 0.05 }), {
      gradeAdjust: true,
    });
    expect(averageGradeAdjustedSpeed(points)).toBeCloseTo(
      3 * gradeCostFactor(0.05),
      2
    );
    expect(averageGradeAdjustedSpeed([point(0), point(1)])).toBeNull();
  });
});

describe('heartRateDrift', () => {
  const speed = (p: ActivityStreamPoint) => p.speed;

  it('is about zero when heart rate holds at a steady pace', () => {
    const { points } = buildActivityStreams(track(40 * 60));
    expect(heartRateDrift(points, speed)?.percent).toBeCloseTo(0, 5);
  });

  it('is positive when heart rate climbs at the same pace', () => {
    // 140 bpm for the first 20 minutes, 147 for the last 20.
    const { points } = buildActivityStreams(
      track(40 * 60, { hr: (i) => (i < 20 * 60 ? 140 : 147) })
    );
    const drift = heartRateDrift(points, speed);
    expect(drift?.firstHalf.heartRate).toBeCloseTo(140, 0);
    expect(drift?.secondHalf.heartRate).toBeCloseTo(147, 0);
    // 3/140 against 3/147: the second half buys about 4.8% less per beat.
    expect(drift?.percent).toBeCloseTo(4.76, 1);
  });

  it('counts the recorded span of raw samples, not an extra interval', () => {
    const every60 = (last: number) =>
      Array.from({ length: last / 60 + 1 }, (_, i) => point(i * 60));
    expect(heartRateDrift(every60(1140), speed)).toBeNull();
    expect(heartRateDrift(every60(1200), speed)).not.toBeNull();
  });

  it('counts exactly 20 minutes of one-second samples after averaging', () => {
    const { points } = buildActivityStreams(track(20 * 60));
    expect(heartRateDrift(points, speed)).not.toBeNull();
  });

  it('adds up two separate 10-minute stretches', () => {
    const first = track(600);
    const second = track(600).map((sample, i) => ({
      ...sample,
      t: at(720 + i),
    }));
    const { points } = buildActivityStreams([...first, ...second]);
    expect(heartRateDrift(points, speed)).not.toBeNull();
  });

  it('does not count the interval around a stop separator', () => {
    // 21 readings 120 s apart, each pair split by an empty stop point.
    const points: ActivityStreamPoint[] = [];
    for (let i = 0; i < 21; i++) {
      if (i > 0) {
        points.push(
          point(i * 120 - 60, {
            speed: null,
            heartRate: null,
            elevation: null,
          })
        );
      }
      points.push(point(i * 120));
    }
    expect(heartRateDrift(points, speed)).toBeNull();
  });

  it('needs 20 minutes with both readings', () => {
    const { points } = buildActivityStreams(track(19 * 60));
    expect(heartRateDrift(points, speed)).toBeNull();
    const noHeart = buildActivityStreams(track(40 * 60)).points.map((p) => ({
      ...p,
      heartRate: null,
    }));
    expect(heartRateDrift(noHeart, speed)).toBeNull();
  });

  it('leaves walking out when asked, so walk breaks do not read as drift', () => {
    // 5 min walking at 1 m/s and 110 bpm, 30 min running at 3 m/s and a
    // steady 150 bpm, 5 min walking at 1 m/s and 130 bpm.
    const walk = (i: number) => i < 300 || i >= 2100;
    const samples = Array.from({ length: 2401 }, (_, i) =>
      point(i, {
        speed: walk(i) ? 1 : 3,
        heartRate: i < 300 ? 110 : i >= 2100 ? 130 : 150,
      })
    );
    const all = heartRateDrift(samples, speed);
    const running = heartRateDrift(samples, speed, { minShareOfMedian: 0.75 });
    expect(all?.percent).toBeGreaterThan(3);
    expect(running?.percent).toBeCloseTo(0, 5);
    expect(running?.firstHalf.heartRate).toBeCloseTo(150, 5);
  });

  it('can be measured against power', () => {
    const points = Array.from({ length: 2401 }, (_, i) =>
      point(i, { power: 200, heartRate: 130 })
    );
    expect(heartRateDrift(points, (p) => p.power)?.percent).toBeCloseTo(0, 5);
  });
});
