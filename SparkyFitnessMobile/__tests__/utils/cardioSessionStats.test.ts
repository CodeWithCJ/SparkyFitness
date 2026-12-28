import type { TFunction } from 'i18next';
import {
  sessionStats,
  type CardioSessionItem,
} from '../../src/utils/cardioSessionStats';

// The default value carries the English text; interpolate like i18next does.
const t = ((
  _key: string,
  options?: { defaultValue?: string; [name: string]: unknown }
) =>
  (options?.defaultValue ?? '').replace(
    /\{\{(\w+)\}\}/g,
    (_match, name: string) => String(options?.[name] ?? '')
  )) as unknown as TFunction;

const session = (overrides: Partial<CardioSessionItem>): CardioSessionItem =>
  ({
    id: 's1',
    userId: 'u1',
    exerciseName: 'Running',
    category: 'Cardio',
    entryDate: '2026-11-26',
    entryTime: null,
    durationMinutes: 4,
    movingDurationMinutes: null,
    distanceMeters: null,
    distanceFormatted: null,
    avgPaceSecondsPerKm: null,
    formattedPace: null,
    caloriesBurned: 30,
    avgHeartRate: 113,
    ...overrides,
  }) as CardioSessionItem;

const heartRateLabel = (item: CardioSessionItem): string | undefined =>
  sessionStats(t, item, 'miles', 'celsius').find((stat) => stat.key === 'hr')
    ?.label;

describe('sessionStats heart rate label', () => {
  it('says what measured the heart rate', () => {
    expect(heartRateLabel(session({ hrSource: 'watch' }))).toBe(
      'Avg heart rate · Watch'
    );
    expect(heartRateLabel(session({ hrSource: 'headphones' }))).toBe(
      'Avg heart rate · Headphones'
    );
  });

  it('adds nothing for a workout whose source is unknown', () => {
    expect(heartRateLabel(session({ hrSource: null }))).toBe('Avg heart rate');
    expect(heartRateLabel(session({}))).toBe('Avg heart rate');
  });
});

describe('sessionStats speed and pace tiles', () => {
  it('shows Speed in km/h and mph for cycling derived from distance and duration', () => {
    const ride = session({
      exerciseName: 'Outdoor Cycling',
      distanceMeters: 27_390,
      distanceFormatted: 27.39,
      durationMinutes: 104,
      formattedPace: '3:48 /km',
    });

    const metric = sessionStats(t, ride, 'km', 'celsius');
    expect(metric.find((stat) => stat.key === 'speed')).toEqual({
      key: 'speed',
      label: 'Speed',
      value: '15.8 km/h',
    });
    expect(metric.find((stat) => stat.key === 'pace')).toBeUndefined();

    const imperial = sessionStats(
      t,
      { ...ride, distanceFormatted: 17.02, formattedPace: '6:07 /mi' },
      'miles',
      'celsius'
    );
    expect(imperial.find((stat) => stat.key === 'speed')).toEqual({
      key: 'speed',
      label: 'Speed',
      value: '9.8 mph',
    });
    expect(imperial.find((stat) => stat.key === 'pace')).toBeUndefined();
  });

  it('prefers avgSpeedMps over distance/duration for cycling', () => {
    const ride = session({
      exerciseName: 'Bike Ride',
      distanceMeters: 20_000,
      distanceFormatted: 20,
      durationMinutes: 60,
      avgSpeedMps: 6.25, // 22.5 km/h or 14.0 mph
    });

    expect(
      sessionStats(t, ride, 'km', 'celsius').find(
        (stat) => stat.key === 'speed'
      )?.value
    ).toBe('22.5 km/h');
    expect(
      sessionStats(t, ride, 'miles', 'celsius').find(
        (stat) => stat.key === 'speed'
      )?.value
    ).toBe('14.0 mph');
  });

  it('shows Speed for an indoor cycling workout with avgSpeedMps and no distance', () => {
    const indoorRide = session({
      exerciseName: 'Indoor Cycling',
      distanceMeters: null,
      distanceFormatted: null,
      durationMinutes: 45,
      avgSpeedMps: 5, // 18.0 km/h
    });

    expect(
      sessionStats(t, indoorRide, 'km', 'celsius').find(
        (stat) => stat.key === 'speed'
      )
    ).toEqual({
      key: 'speed',
      label: 'Speed',
      value: '18.0 km/h',
    });
  });

  it('keeps Pace cleanly for running and walking even when avgSpeedMps is present', () => {
    for (const exerciseName of ['Morning Run', 'Brisk Walk']) {
      const stats = sessionStats(
        t,
        session({
          exerciseName,
          distanceMeters: 5000,
          distanceFormatted: 5,
          durationMinutes: 25,
          formattedPace: '5:00 /km',
          avgSpeedMps: 3.33,
        }),
        'km',
        'celsius'
      );
      expect(stats.find((stat) => stat.key === 'pace')).toEqual({
        key: 'pace',
        label: 'Pace',
        value: '5:00 /km',
      });
      expect(stats.find((stat) => stat.key === 'speed')).toBeUndefined();
    }
  });

  it('shows Speed for non-cycling workouts with avgSpeedMps when formattedPace is absent', () => {
    const stats = sessionStats(
      t,
      session({
        exerciseName: 'Inline Skating',
        distanceMeters: null,
        distanceFormatted: null,
        formattedPace: null,
        avgSpeedMps: 4.5, // 16.2 km/h
      }),
      'km',
      'celsius'
    );
    expect(stats.find((stat) => stat.key === 'speed')).toEqual({
      key: 'speed',
      label: 'Speed',
      value: '16.2 km/h',
    });
  });

  it('ignores non-positive or non-finite avgSpeedMps', () => {
    const stats = sessionStats(
      t,
      session({
        exerciseName: 'Cycling',
        distanceMeters: null,
        distanceFormatted: null,
        avgSpeedMps: 0,
      }),
      'km',
      'celsius'
    );
    expect(stats.find((stat) => stat.key === 'speed')).toBeUndefined();
  });
});
