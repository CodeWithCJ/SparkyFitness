import { DailyHealthMetrics } from '@workspace/shared';
import { selectDisplayableHealthMetrics } from '@/utils/dailyHealthMetrics';

// daily_health_metrics holds one row per provider per day and the API orders
// only by entry_date, so the first row for a date is arbitrary. Taking index 0
// hid the Daily Wearable Health Summary card behind an empty shell row for any
// user with more than one provider connected (issue #2471 follow-up).
const row = (overrides: Partial<DailyHealthMetrics>): DailyHealthMetrics =>
  ({
    source_provider: 'garmin',
    body_battery_highest: null,
    avg_stress_level: null,
    resting_heart_rate: null,
    vo2_max: null,
    training_readiness_score: null,
    acute_training_load: null,
    weekly_training_load: null,
    ...overrides,
  }) as DailyHealthMetrics;

describe('selectDisplayableHealthMetrics', () => {
  it('skips empty provider rows and returns the one with data', () => {
    const selected = selectDisplayableHealthMetrics([
      row({ source_provider: 'healthkit' }),
      row({ source_provider: 'polar', resting_heart_rate: 54 }),
      row({ source_provider: 'garmin' }),
    ]);

    expect(selected?.source_provider).toBe('polar');
    expect(selected?.resting_heart_rate).toBe(54);
  });

  it('ignores out-of-range levels when selecting a provider', () => {
    const unavailable = row({
      avg_stress_level: -1,
      max_stress_level: -2,
      body_battery_charged: -1,
      body_battery_highest: 101,
      body_battery_lowest: -1,
    });
    const polar = row({ source_provider: 'polar', resting_heart_rate: 54 });
    expect(selectDisplayableHealthMetrics([unavailable, polar])).toBe(polar);
    expect(selectDisplayableHealthMetrics([unavailable])).toBeUndefined();
  });

  it('selects provider row when acute_training_load is present', () => {
    const selected = selectDisplayableHealthMetrics([
      row({ source_provider: 'polar', acute_training_load: 45.2 }),
    ]);

    expect(selected?.source_provider).toBe('polar');
    expect(selected?.acute_training_load).toBe(45.2);
  });

  it('returns undefined when no provider reported a displayable metric', () => {
    expect(
      selectDisplayableHealthMetrics([
        row({ source_provider: 'healthkit' }),
        row({ source_provider: 'garmin' }),
      ])
    ).toBeUndefined();
  });

  it('treats zero as a real reading, not missing data', () => {
    const selected = selectDisplayableHealthMetrics([
      row({ source_provider: 'garmin', body_battery_highest: 0 }),
    ]);

    expect(selected?.source_provider).toBe('garmin');
  });

  it.each([
    'body_battery_lowest',
    'body_battery_charged',
    'body_battery_drained',
  ] as const)('selects the provider when only %s is zero', (field) => {
    const garmin = row({ source_provider: 'garmin', [field]: 0 });

    expect(
      selectDisplayableHealthMetrics([
        row({ source_provider: 'healthkit' }),
        garmin,
      ])
    ).toBe(garmin);
  });

  it('handles an undefined or empty list', () => {
    expect(selectDisplayableHealthMetrics(undefined)).toBeUndefined();
    expect(selectDisplayableHealthMetrics([])).toBeUndefined();
  });

  it('keeps the existing provider visible when another only has partial Battery', () => {
    const partial = row({ source_provider: 'garmin', body_battery_charged: 0 });
    const withRestingHeartRate = row({
      source_provider: 'polar',
      resting_heart_rate: 52,
    });

    expect(
      selectDisplayableHealthMetrics([partial, withRestingHeartRate])
    ).toBe(withRestingHeartRate);
    expect(
      selectDisplayableHealthMetrics([withRestingHeartRate, partial])
    ).toBe(withRestingHeartRate);
  });

  it.each([
    'max_stress_level',
    'heart_rate_recovery_1min',
    'fitness_age',
    'recovery_time_hours',
  ] as const)(
    'uses %s alone only after existing headline readings',
    (field) => {
      const supplemental = row({ source_provider: 'garmin', [field]: 0 });
      const headline = row({
        source_provider: 'polar',
        resting_heart_rate: 52,
      });

      expect(selectDisplayableHealthMetrics([row({}), supplemental])).toBe(
        supplemental
      );
      expect(selectDisplayableHealthMetrics([supplemental, headline])).toBe(
        headline
      );
    }
  );

  it('ignores unavailable supplemental readings', () => {
    expect(
      selectDisplayableHealthMetrics([
        row({
          max_stress_level: 101,
          heart_rate_recovery_1min: -1,
          fitness_age: Number.NaN,
          recovery_time_hours: -1,
        }),
      ])
    ).toBeUndefined();
  });

  it('ignores fields the card does not display', () => {
    expect(
      selectDisplayableHealthMetrics([
        row({
          source_provider: 'polar',
          total_steps: 8154,
        } as Partial<DailyHealthMetrics>),
      ])
    ).toBeUndefined();
  });

  it('ignores Polar unavailable training load sentinels (0 strain with -1 ratio/tolerance)', () => {
    expect(
      selectDisplayableHealthMetrics([
        row({
          source_provider: 'polar',
          acute_training_load: 0,
          chronic_training_load: -1,
          acwr_ratio: -1,
        }),
      ])
    ).toBeUndefined();
  });

  it('counts a row holding only running fitness figures as displayable', () => {
    const selected = selectDisplayableHealthMetrics([
      row({ source_provider: 'healthkit' }),
      row({
        source_provider: 'garmin',
        race_prediction_5k_seconds: 1500,
      } as Partial<DailyHealthMetrics>),
    ]);

    expect(selected?.source_provider).toBe('garmin');
    expect(
      selectDisplayableHealthMetrics([
        row({ hill_score: 0 } as Partial<DailyHealthMetrics>),
      ])
    ).toBeDefined();
    expect(
      selectDisplayableHealthMetrics([
        row({ lactate_threshold_bpm: 165 } as Partial<DailyHealthMetrics>),
      ])
    ).toBeDefined();
  });
});
