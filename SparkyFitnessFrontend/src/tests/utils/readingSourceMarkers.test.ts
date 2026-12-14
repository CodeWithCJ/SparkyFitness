import {
  MAX_SOURCE_MARKER_READINGS,
  readingSourceName,
  sourceMarkerPath,
  sourceMarkerPlan,
} from '@/utils/readingSourceMarkers';

const readings = (count: number, sources: string[]) =>
  Array.from({ length: count }, (_, i) => ({
    value: 50 + (i % 7),
    source: sources[i % sources.length],
  }));

describe('readingSourceName', () => {
  it('uses the app-wide source names', () => {
    expect(readingSourceName('manual')).toBe('Sparky');
    expect(readingSourceName('withings')).toBe('Withings');
    expect(readingSourceName('health_connect')).toBe('Health Connect');
  });

  it('names no source for a missing or blank tag', () => {
    expect(readingSourceName(undefined)).toBeNull();
    expect(readingSourceName(null)).toBeNull();
    expect(readingSourceName('  ')).toBeNull();
  });

  it('names a tag that matches an Object.prototype key as text', () => {
    expect(readingSourceName('constructor')).toBe('Constructor');
    expect(readingSourceName('__proto__')).toBe('Proto');
    expect(readingSourceName('toString')).toBe('toString');
  });
});

describe('sourceMarkerPlan', () => {
  it('draws no markers for a single source', () => {
    const plan = sourceMarkerPlan(readings(20, ['manual']));
    expect(plan.sources).toEqual([{ name: 'Sparky', shape: 'circle' }]);
    expect(plan.showMarkers).toBe(false);
  });

  it('gives shapes by display name, not by how many readings a source has', () => {
    const few = sourceMarkerPlan([
      ...readings(30, ['withings']),
      ...readings(2, ['manual']),
      ...readings(1, ['Health Connect']),
    ]);
    const many = sourceMarkerPlan([
      ...readings(1, ['withings']),
      ...readings(30, ['manual']),
      ...readings(2, ['Health Connect']),
    ]);
    const expected = [
      { name: 'Health Connect', shape: 'circle' },
      { name: 'Sparky', shape: 'triangle' },
      { name: 'Withings', shape: 'square' },
    ];
    expect(few.sources).toEqual(expected);
    expect(many.sources).toEqual(expected);
    expect(few.showMarkers).toBe(true);
  });

  it('plans markers when a tag matches an Object.prototype key', () => {
    const plan = sourceMarkerPlan(readings(6, ['manual', 'constructor']));
    expect(plan.sources).toEqual([
      { name: 'Constructor', shape: 'circle' },
      { name: 'Sparky', shape: 'triangle' },
    ]);
    expect(plan.showMarkers).toBe(true);
  });

  it('counts tags with the same display name as one source', () => {
    const plan = sourceMarkerPlan(
      readings(4, ['health_connect', 'Health Connect'])
    );
    expect(plan.sources.map((s) => s.name)).toEqual(['Health Connect']);
    expect(plan.showMarkers).toBe(false);
  });

  it('gives the fifth and later sources a plus', () => {
    const plan = sourceMarkerPlan(
      readings(6, ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'])
    );
    expect(plan.sources.map((s) => s.shape)).toEqual([
      'circle',
      'triangle',
      'square',
      'diamond',
      'plus',
      'plus',
    ]);
  });

  it('ignores readings without a value or a source', () => {
    const plan = sourceMarkerPlan([
      { value: 1, source: 'manual' },
      { value: null, source: 'withings' },
      { value: 2, source: '' },
    ]);
    expect(plan.sources.map((s) => s.name)).toEqual(['Sparky']);
    expect(plan.showMarkers).toBe(false);
  });

  it('draws markers up to the cap and none above it', () => {
    expect(
      sourceMarkerPlan(
        readings(MAX_SOURCE_MARKER_READINGS, ['manual', 'withings'])
      ).showMarkers
    ).toBe(true);
    const over = sourceMarkerPlan(
      readings(MAX_SOURCE_MARKER_READINGS + 1, ['manual', 'withings'])
    );
    expect(over.showMarkers).toBe(false);
    expect(over.sources).toHaveLength(2);
  });
});

describe('sourceMarkerPath', () => {
  it('draws each shape as a closed path around its centre', () => {
    for (const shape of [
      'circle',
      'diamond',
      'triangle',
      'square',
      'plus',
    ] as const) {
      const path = sourceMarkerPath(shape, 100, 50, 8);
      expect(path).toMatch(/^M[\d.]+ [\d.]+ .* Z$/);
      const numbers = path
        .replace(/a[^L]*Z$/, '')
        .match(/[\d.]+/g)!
        .map(Number);
      // Every point stays within the marker box, scaled up a little for angles.
      for (let i = 0; i < numbers.length; i += 2) {
        expect(Math.abs(numbers[i]! - 100)).toBeLessThanOrEqual(5.25);
        expect(Math.abs(numbers[i + 1]! - 50)).toBeLessThanOrEqual(5.25);
      }
    }
  });

  it('gives each shape a different outline', () => {
    const paths = new Set(
      (['circle', 'diamond', 'triangle', 'square', 'plus'] as const).map(
        (shape) => sourceMarkerPath(shape, 0, 0)
      )
    );
    expect(paths.size).toBe(5);
  });
});
