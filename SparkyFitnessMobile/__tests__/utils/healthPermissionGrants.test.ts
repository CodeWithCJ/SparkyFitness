import { metricsCoveredByGrant } from '../../src/utils/healthPermissionGrants';
import type { HealthMetric } from '../../src/HealthMetrics';

const metric = (
  stateKey: string,
  permissions: HealthMetric['permissions'],
  optionalPermissions?: HealthMetric['optionalPermissions']
): HealthMetric =>
  ({
    id: stateKey,
    stateKey,
    permissions,
    optionalPermissions,
  }) as unknown as HealthMetric;

describe('metricsCoveredByGrant', () => {
  test('keeps the metrics whose own permissions were all granted', () => {
    const steps = metric('isStepsSyncEnabled', [
      { accessType: 'read', recordType: 'Steps' },
    ]);
    const activeCalories = metric('isCaloriesSyncEnabled', [
      { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
      { accessType: 'read', recordType: 'BasalMetabolicRate' },
    ]);
    // The person left this one unticked in the Health Connect sheet.
    const heartRate = metric('isHeartRateSyncEnabled', [
      { accessType: 'read', recordType: 'HeartRate' },
    ]);

    const covered = metricsCoveredByGrant(
      [steps, activeCalories, heartRate],
      [
        { accessType: 'read', recordType: 'Steps' },
        { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
        { accessType: 'write', recordType: 'BasalMetabolicRate' },
      ]
    );

    expect([...covered]).toEqual(['isStepsSyncEnabled']);
  });

  test('covers a metric when all required permissions are granted and optional permissions are declined', () => {
    const exercise = metric(
      'isExerciseSessionSyncEnabled',
      [
        { accessType: 'read', recordType: 'ExerciseSession' },
        { accessType: 'read', recordType: 'Distance' },
      ],
      [
        { accessType: 'read', recordType: 'BasalMetabolicRate' },
        { accessType: 'read', recordType: 'ElevationGained' },
        { accessType: 'read', recordType: 'FloorsClimbed' },
      ]
    );

    const covered = metricsCoveredByGrant(
      [exercise],
      [
        { accessType: 'read', recordType: 'ExerciseSession' },
        { accessType: 'read', recordType: 'Distance' },
      ]
    );

    expect([...covered]).toEqual(['isExerciseSessionSyncEnabled']);
  });
});
