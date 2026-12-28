import {
  buildHypnogramSegments,
  buildRestlessSegments,
  getHypnogramWindow,
  hypnogramLanesToShow,
  restlessSecondsInStages,
} from '../../src/components/Hypnogram';
import { buildStageEvent } from '../helpers/sleepFixtures';

const BOUNDS = { width: 300 };

/** Four contiguous 30-minute stages spanning 23:00 → 01:00. */
const contiguousStages = () => [
  buildStageEvent({
    id: 's1',
    stage_type: 'light',
    start_time: '2026-08-22T23:00:00+00:00',
    end_time: '2026-08-22T23:30:00+00:00',
  }),
  buildStageEvent({
    id: 's2',
    stage_type: 'deep',
    start_time: '2026-08-22T23:30:00+00:00',
    end_time: '2026-08-23T00:00:00+00:00',
  }),
  buildStageEvent({
    id: 's3',
    stage_type: 'rem',
    start_time: '2026-08-23T00:00:00+00:00',
    end_time: '2026-08-23T00:30:00+00:00',
  }),
  buildStageEvent({
    id: 's4',
    stage_type: 'awake',
    start_time: '2026-08-23T00:30:00+00:00',
    end_time: '2026-08-23T01:00:00+00:00',
  }),
];

describe('buildHypnogramSegments', () => {
  test('lays four contiguous stages out proportionally across the bounds', () => {
    const segments = buildHypnogramSegments(contiguousStages(), BOUNDS);

    expect(segments).toHaveLength(4);
    const totalWidth = segments.reduce(
      (sum, segment) => sum + segment.width,
      0
    );
    expect(totalWidth).toBeCloseTo(BOUNDS.width, 5);
    expect(segments.map((segment) => segment.lane)).toEqual([
      'light',
      'deep',
      'rem',
      'awake',
    ]);
  });

  test('sorts out-of-order events before laying them out', () => {
    const [first, second, third, fourth] = contiguousStages();
    const shuffled = [third, first, fourth, second];

    const segments = buildHypnogramSegments(shuffled, BOUNDS);

    expect(segments.map((segment) => segment.lane)).toEqual([
      'light',
      'deep',
      'rem',
      'awake',
    ]);
    for (let index = 1; index < segments.length; index++) {
      expect(segments[index].x).toBeGreaterThan(segments[index - 1].x);
    }
  });

  test('clamps a zero-length stage instead of emitting a zero or NaN width', () => {
    const stages = [
      ...contiguousStages(),
      buildStageEvent({
        id: 'zero',
        stage_type: 'rem',
        start_time: '2026-08-23T00:15:00+00:00',
        end_time: '2026-08-23T00:15:00+00:00',
      }),
    ];

    const segments = buildHypnogramSegments(stages, BOUNDS);

    for (const segment of segments) {
      expect(Number.isNaN(segment.width)).toBe(false);
      expect(segment.width).toBeGreaterThan(0);
    }
  });

  test('keeps overlapping stages positive-width and preserves the overall span', () => {
    const stages = [
      buildStageEvent({
        id: 'a',
        stage_type: 'light',
        start_time: '2026-08-22T23:00:00+00:00',
        end_time: '2026-08-23T00:00:00+00:00',
      }),
      buildStageEvent({
        id: 'b',
        stage_type: 'deep',
        start_time: '2026-08-22T23:30:00+00:00',
        end_time: '2026-08-23T00:30:00+00:00',
      }),
    ];

    const segments = buildHypnogramSegments(stages, BOUNDS);

    expect(segments).toHaveLength(2);
    for (const segment of segments) {
      expect(segment.width).toBeGreaterThan(0);
      expect(Number.isNaN(segment.x)).toBe(false);
    }
    // Span runs min(start) → max(end): the first starts at 0 and the last ends at width.
    expect(segments[0].x).toBeCloseTo(0, 5);
    const last = segments[segments.length - 1];
    expect(last.x + last.width).toBeCloseTo(BOUNDS.width, 5);
  });

  test('maps an unrecognized stage_type to the explicit fallback lane', () => {
    const stages = [
      buildStageEvent({
        id: 'unknown',
        stage_type: 'asleep_unspecified',
        start_time: '2026-08-22T23:00:00+00:00',
        end_time: '2026-08-23T00:00:00+00:00',
      }),
    ];

    expect(() => buildHypnogramSegments(stages, BOUNDS)).not.toThrow();
    const segments = buildHypnogramSegments(stages, BOUNDS);

    expect(segments).toHaveLength(1);
    expect(segments[0].lane).toBe('other');
    // The raw value is preserved so the renderer can still label it.
    expect(segments[0].stageType).toBe('asleep_unspecified');
  });

  test('drops in_bed envelopes so they do not stretch the hypnogram as Other', () => {
    const stages = [
      buildStageEvent({
        id: 'envelope',
        stage_type: 'in_bed',
        start_time: '2026-08-22T22:10:00+00:00',
        end_time: '2026-08-23T06:03:00+00:00',
      }),
      buildStageEvent({
        id: 'rem',
        stage_type: 'rem',
        start_time: '2026-08-23T02:20:00+00:00',
        end_time: '2026-08-23T03:50:00+00:00',
      }),
      buildStageEvent({
        id: 'light',
        stage_type: 'light',
        start_time: '2026-08-23T03:50:00+00:00',
        end_time: '2026-08-23T05:45:00+00:00',
      }),
    ];

    const segments = buildHypnogramSegments(stages, BOUNDS);
    expect(segments.map((segment) => segment.lane)).toEqual(['rem', 'light']);
    expect(segments[0].x).toBeCloseTo(0, 5);
    const last = segments[segments.length - 1];
    expect(last.x + last.width).toBeCloseTo(BOUNDS.width, 5);

    const window = getHypnogramWindow(stages);
    expect(window?.startMs).toBe(Date.parse('2026-08-23T02:20:00+00:00'));
    expect(window?.endMs).toBe(Date.parse('2026-08-23T05:45:00+00:00'));
    expect(hypnogramLanesToShow(stages)).toEqual([
      'awake',
      'rem',
      'light',
      'deep',
    ]);
  });

  test('an in_bed-only session produces no plotted segments', () => {
    const stages = [
      buildStageEvent({
        id: 'envelope',
        stage_type: 'in_bed',
        start_time: '2026-08-22T22:10:00+00:00',
        end_time: '2026-08-23T06:03:00+00:00',
      }),
    ];

    expect(buildHypnogramSegments(stages, BOUNDS)).toEqual([]);
    expect(getHypnogramWindow(stages)).toBeNull();
  });

  test('returns [] for an empty array, driving the screen’s empty state', () => {
    expect(buildHypnogramSegments([], BOUNDS)).toEqual([]);
  });

  test('a single stage spanning the window fills the full width', () => {
    const stages = [
      buildStageEvent({
        id: 'only',
        stage_type: 'deep',
        start_time: '2026-08-22T23:00:00+00:00',
        end_time: '2026-08-23T06:00:00+00:00',
      }),
    ];

    const segments = buildHypnogramSegments(stages, BOUNDS);

    expect(segments).toHaveLength(1);
    expect(segments[0].x).toBeCloseTo(0, 5);
    expect(segments[0].width).toBeCloseTo(BOUNDS.width, 5);
  });

  test('parses +00:00 and Z offsets identically', () => {
    const withOffset = contiguousStages();
    const withZulu = withOffset.map((stage) => ({
      ...stage,
      start_time: stage.start_time.replace('+00:00', 'Z'),
      end_time: stage.end_time.replace('+00:00', 'Z'),
    }));

    expect(buildHypnogramSegments(withZulu, BOUNDS)).toEqual(
      buildHypnogramSegments(withOffset, BOUNDS)
    );
  });

  describe('asleep, stage unspecified (#4126)', () => {
    const asleepNight = () => [
      buildStageEvent({
        id: 'a1',
        stage_type: 'asleep',
        start_time: '2026-08-22T23:00:00+00:00',
        end_time: '2026-08-23T03:00:00+00:00',
      }),
      buildStageEvent({
        id: 'a2',
        stage_type: 'awake',
        start_time: '2026-08-23T03:00:00+00:00',
        end_time: '2026-08-23T03:20:00+00:00',
      }),
    ];

    test('gets its own lane, under Awake, only on nights that have it', () => {
      expect(hypnogramLanesToShow(asleepNight())).toEqual([
        'awake',
        'asleep',
        'rem',
        'light',
        'deep',
      ]);
      expect(hypnogramLanesToShow(contiguousStages())).not.toContain('asleep');
    });

    test('is drawn in its own lane, not as light sleep', () => {
      const segments = buildHypnogramSegments(asleepNight(), BOUNDS);
      expect(segments.map((segment) => segment.lane)).toEqual([
        'asleep',
        'awake',
      ]);
    });
  });
});

describe('restlessSecondsInStages', () => {
  test('counts only the part inside the stages, 0 when none is', () => {
    const before = { t: '2026-08-22T22:00:00Z', end: '2026-08-22T22:02:00Z' };
    const across = { t: '2026-08-22T22:59:00Z', end: '2026-08-22T23:01:00Z' };
    expect(restlessSecondsInStages([before], contiguousStages())).toBe(0);
    expect(restlessSecondsInStages([before, across], contiguousStages())).toBe(
      60
    );
  });
});

describe('buildRestlessSegments', () => {
  test('places spans on the stage timeline and drops those outside it', () => {
    const segments = buildRestlessSegments(
      [
        { t: '2026-08-22T23:30:00Z', end: '2026-08-22T23:32:00Z' },
        { t: '2026-08-23T03:00:00Z', end: '2026-08-23T03:01:00Z' },
        { t: 'not a date', end: '2026-08-23T00:01:00Z' },
      ],
      contiguousStages(),
      BOUNDS
    );
    // 23:00 to 01:00 over 300 px: 2.5 px a minute.
    expect(segments).toEqual([{ x: 75, width: 5 }]);
  });

  test('draws nothing without stages', () => {
    expect(
      buildRestlessSegments(
        [{ t: '2026-08-22T23:30:00Z', end: '2026-08-22T23:32:00Z' }],
        [],
        BOUNDS
      )
    ).toEqual([]);
  });
});
