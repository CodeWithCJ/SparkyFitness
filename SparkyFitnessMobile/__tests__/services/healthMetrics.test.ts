import { HEALTH_METRICS, metricReadKind } from '../../src/HealthMetrics';
import {
  healthMetricPermissions,
  missingRequiredHealthMetricPermissions,
} from '../../src/utils/healthPermissionGrants';

describe('metricReadKind', () => {
  test('exactly the six day-aggregated metrics declare readKind cumulative-day', () => {
    const cumulative = HEALTH_METRICS.filter(
      (metric) => metricReadKind(metric) === 'cumulative-day'
    )
      .map((metric) => metric.recordType)
      .sort();

    expect(cumulative).toEqual([
      'ActiveCaloriesBurned',
      'BasalMetabolicRate',
      'Distance',
      'FloorsClimbed',
      'Steps',
      'TotalCaloriesBurned',
    ]);
  });

  test('derives min-max-avg-day from the aggregation strategy', () => {
    expect(metricReadKind({ aggregationStrategy: 'min-max-avg' })).toBe(
      'min-max-avg-day'
    );
    expect(metricReadKind({ aggregationStrategy: 'min-max-time-avg' })).toBe(
      'min-max-avg-day'
    );
    const heartRate = HEALTH_METRICS.find(
      (metric) => metric.recordType === 'HeartRate'
    );
    expect(metricReadKind(heartRate!)).toBe('min-max-avg-day');
  });

  test('defaults to raw for everything else, including sum/last strategies', () => {
    expect(metricReadKind({})).toBe('raw');
    expect(metricReadKind({ aggregationStrategy: 'sum' })).toBe('raw');
    expect(metricReadKind({ aggregationStrategy: 'last' })).toBe('raw');
  });

  test('an explicit readKind wins over the derived default', () => {
    expect(
      metricReadKind({ readKind: 'raw', aggregationStrategy: 'min-max-avg' })
    ).toBe('raw');
  });

  test('no metric carries the retired iosAggregatedSync flag', () => {
    for (const metric of HEALTH_METRICS) {
      expect(metric).not.toHaveProperty('iosAggregatedSync');
    }
  });
});

describe('HEALTH_METRICS', () => {
  test('Active Calories requests permissions needed for its total-minus-basal fallback', () => {
    const activeCaloriesMetric = HEALTH_METRICS.find(
      (metric) => metric.recordType === 'ActiveCaloriesBurned'
    );

    expect(activeCaloriesMetric?.permissions).toEqual(
      expect.arrayContaining([
        { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
        { accessType: 'read', recordType: 'TotalCaloriesBurned' },
        { accessType: 'read', recordType: 'BasalMetabolicRate' },
      ])
    );
  });

  test('Exercise Session keeps core workout permissions required and optional enrichment permissions separate', () => {
    const exerciseSessionMetric = HEALTH_METRICS.find(
      (metric) => metric.recordType === 'ExerciseSession'
    );

    expect(exerciseSessionMetric).toBeDefined();
    expect(exerciseSessionMetric?.permissions).toEqual(
      expect.arrayContaining([
        { accessType: 'read', recordType: 'ExerciseSession' },
        { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
        { accessType: 'read', recordType: 'TotalCaloriesBurned' },
        { accessType: 'read', recordType: 'Distance' },
        { accessType: 'read', recordType: 'Steps' },
      ])
    );
    expect(exerciseSessionMetric?.permissions).not.toEqual(
      expect.arrayContaining([
        { accessType: 'read', recordType: 'BasalMetabolicRate' },
      ])
    );
    expect(exerciseSessionMetric?.permissions).not.toEqual(
      expect.arrayContaining([
        { accessType: 'read', recordType: 'ElevationGained' },
      ])
    );
    expect(exerciseSessionMetric?.permissions).not.toEqual(
      expect.arrayContaining([
        { accessType: 'read', recordType: 'FloorsClimbed' },
      ])
    );
    expect(exerciseSessionMetric?.optionalPermissions).toEqual(
      expect.arrayContaining([
        { accessType: 'read', recordType: 'BasalMetabolicRate' },
        { accessType: 'read', recordType: 'ElevationGained' },
        { accessType: 'read', recordType: 'FloorsClimbed' },
      ])
    );
    expect(healthMetricPermissions(exerciseSessionMetric!)).toEqual(
      expect.arrayContaining([
        { accessType: 'read', recordType: 'ExerciseSession' },
        { accessType: 'read', recordType: 'BasalMetabolicRate' },
        { accessType: 'read', recordType: 'ElevationGained' },
        { accessType: 'read', recordType: 'FloorsClimbed' },
      ])
    );
    expect(
      missingRequiredHealthMetricPermissions(
        exerciseSessionMetric!,
        exerciseSessionMetric!.permissions
      )
    ).toEqual([]);
  });
});
