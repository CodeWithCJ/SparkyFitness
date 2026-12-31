import { migrateEnabledMetricPermissionsIfNeeded } from '../../../src/services/shared/healthPermissionMigration';

jest.mock('../../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

describe('migrateEnabledMetricPermissionsIfNeeded', () => {
  const metrics: {
    stateKey: string;
    permissions: { accessType: 'read' | 'write'; recordType: string }[];
  }[] = [
    {
      stateKey: 'isExerciseSessionSyncEnabled',
      permissions: [
        { accessType: 'read', recordType: 'ExerciseSession' },
        { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
        { accessType: 'read', recordType: 'TotalCaloriesBurned' },
      ],
    },
    {
      stateKey: 'isStepsSyncEnabled',
      permissions: [{ accessType: 'read', recordType: 'Steps' }],
    },
  ];

  const loadHealthPreference = jest.fn();
  const saveHealthPreference = jest.fn();
  const requestHealthPermissions = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('read-only repair cannot mark the full Android permission migration complete', async () => {
    loadHealthPreference.mockResolvedValue(5);
    requestHealthPermissions.mockResolvedValue(true);
    const params = {
      healthMetricStates: { isStepsSyncEnabled: true },
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      requestHealthPermissions,
      logTag: '[test]',
    };
    const steps = { accessType: 'read', recordType: 'Steps' };
    await expect(
      migrateEnabledMetricPermissionsIfNeeded({ ...params, readOnly: true })
    ).resolves.toBe(true);
    expect(requestHealthPermissions).toHaveBeenCalledWith([steps]);
    expect(saveHealthPreference).not.toHaveBeenCalled();
    const weight = { accessType: 'write' as const, recordType: 'Weight' };
    await migrateEnabledMetricPermissionsIfNeeded({
      ...params,
      extraPermissions: [weight],
    });
    expect(requestHealthPermissions).toHaveBeenLastCalledWith([steps, weight]);
    expect(saveHealthPreference).toHaveBeenCalledWith(
      'healthPermissionsVersion',
      6
    );
  });

  test('a paused upgrade still requests missing workout permissions on approval', async () => {
    let version = 5;
    loadHealthPreference.mockImplementation(async () => version);
    saveHealthPreference.mockImplementation(async (_, next) => {
      version = next;
    });
    requestHealthPermissions.mockResolvedValue(true);
    const optional = {
      accessType: 'read' as const,
      recordType: 'ElevationGained',
    };
    const params = {
      metrics: [{ ...metrics[0]!, optionalPermissions: [optional] }],
      loadHealthPreference,
      saveHealthPreference,
      requestHealthPermissions,
      getGrantedHealthPermissions: async () => metrics[0]!.permissions,
      logTag: '[test]',
    };
    await migrateEnabledMetricPermissionsIfNeeded({
      ...params,
      healthMetricStates: null,
    });
    expect(version).toBe(5);
    expect(requestHealthPermissions).not.toHaveBeenCalled();
    await migrateEnabledMetricPermissionsIfNeeded({
      ...params,
      healthMetricStates: { isExerciseSessionSyncEnabled: true },
    });
    expect(requestHealthPermissions).toHaveBeenCalledWith(
      expect.arrayContaining([optional])
    );
    expect(version).toBe(6);
  });

  test('skips migration when the stored version is current', async () => {
    loadHealthPreference.mockResolvedValue(6);

    const result = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: { isExerciseSessionSyncEnabled: true },
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      requestHealthPermissions,
      logTag: '[HealthConnectService]',
    });

    expect(result).toBe(true);
    expect(requestHealthPermissions).not.toHaveBeenCalled();
    expect(saveHealthPreference).not.toHaveBeenCalled();
  });

  test('saves the new version without prompting when no metrics are enabled', async () => {
    loadHealthPreference.mockResolvedValue(null);

    const result = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: {},
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      requestHealthPermissions,
      logTag: '[HealthConnectService]',
    });

    expect(result).toBe(true);
    expect(requestHealthPermissions).not.toHaveBeenCalled();
    expect(saveHealthPreference).toHaveBeenCalledWith(
      'healthPermissionsVersion',
      6
    );
  });

  test('persists the new version after all enabled permissions are granted', async () => {
    loadHealthPreference.mockResolvedValue(2);
    requestHealthPermissions.mockResolvedValue(true);

    const result = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: {
        isExerciseSessionSyncEnabled: true,
        isStepsSyncEnabled: false,
      },
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      requestHealthPermissions,
      logTag: '[HealthConnectService]',
    });

    expect(result).toBe(true);
    expect(requestHealthPermissions).toHaveBeenCalledWith(
      metrics[0].permissions
    );
    expect(saveHealthPreference).toHaveBeenCalledWith(
      'healthPermissionsVersion',
      6
    );
  });

  test('does not persist the new version when permissions are only partially granted', async () => {
    loadHealthPreference.mockResolvedValue(1);
    requestHealthPermissions.mockResolvedValue(false);

    const result = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: { isExerciseSessionSyncEnabled: true },
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      requestHealthPermissions,
      logTag: '[HealthConnectService]',
    });

    expect(result).toBe(false);
    expect(requestHealthPermissions).toHaveBeenCalledWith(
      metrics[0].permissions
    );
    expect(saveHealthPreference).not.toHaveBeenCalled();
  });

  test('does not persist the new version when requesting permissions throws', async () => {
    loadHealthPreference.mockResolvedValue(1);
    requestHealthPermissions.mockRejectedValue(
      new Error('Permission request failed')
    );

    const result = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: { isExerciseSessionSyncEnabled: true },
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      requestHealthPermissions,
      logTag: '[HealthConnectService]',
    });

    expect(result).toBe(false);
    expect(saveHealthPreference).not.toHaveBeenCalled();
  });
});

describe('writeback directions in the refresh pass', () => {
  const baseArgs = {
    healthMetricStates: { isHydrationSyncEnabled: true },
    metrics: [
      {
        stateKey: 'isHydrationSyncEnabled',
        permissions: [{ accessType: 'read' as const, recordType: 'Hydration' }],
      },
    ],
    logTag: '[Test]',
  };

  it('sends read and write in ONE request, never a read-only one', async () => {
    const requestHealthPermissions = jest.fn().mockResolvedValue(true);
    const saveHealthPreference = jest.fn().mockResolvedValue(undefined);

    await migrateEnabledMetricPermissionsIfNeeded({
      ...baseArgs,
      loadHealthPreference: jest.fn().mockResolvedValue(null),
      saveHealthPreference,
      requestHealthPermissions,
      extraPermissions: [{ accessType: 'write', recordType: 'Hydration' }],
    });

    expect(requestHealthPermissions).toHaveBeenCalledTimes(1);
    expect(requestHealthPermissions).toHaveBeenCalledWith([
      { accessType: 'read', recordType: 'Hydration' },
      { accessType: 'write', recordType: 'Hydration' },
    ]);
  });

  it('re-runs for installs stamped at the previous version', async () => {
    const requestHealthPermissions = jest.fn().mockResolvedValue(true);

    await migrateEnabledMetricPermissionsIfNeeded({
      ...baseArgs,
      loadHealthPreference: jest.fn().mockResolvedValue(5),
      saveHealthPreference: jest.fn().mockResolvedValue(undefined),
      requestHealthPermissions,
      extraPermissions: [{ accessType: 'write', recordType: 'Hydration' }],
    });

    expect(requestHealthPermissions).toHaveBeenCalledTimes(1);
  });

  it('requests optionalPermissions and still stamps the version when only optional permissions are declined', async () => {
    const requestHealthPermissions = jest.fn();
    const requestGrantedHealthPermissions = jest
      .fn()
      .mockResolvedValue([
        { accessType: 'read', recordType: 'ExerciseSession' },
      ]);
    const saveHealthPreference = jest.fn().mockResolvedValue(undefined);

    const result = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: { isExerciseSessionSyncEnabled: true },
      metrics: [
        {
          stateKey: 'isExerciseSessionSyncEnabled',
          permissions: [{ accessType: 'read', recordType: 'ExerciseSession' }],
          optionalPermissions: [
            { accessType: 'read', recordType: 'BasalMetabolicRate' },
            { accessType: 'read', recordType: 'ElevationGained' },
            { accessType: 'read', recordType: 'FloorsClimbed' },
          ],
        },
      ],
      loadHealthPreference: jest.fn().mockResolvedValue(5),
      saveHealthPreference,
      requestHealthPermissions,
      requestGrantedHealthPermissions,
      logTag: '[Test]',
    });

    expect(result).toBe(true);
    expect(requestHealthPermissions).not.toHaveBeenCalled();
    expect(requestGrantedHealthPermissions).toHaveBeenCalledWith([
      { accessType: 'read', recordType: 'ExerciseSession' },
      { accessType: 'read', recordType: 'BasalMetabolicRate' },
      { accessType: 'read', recordType: 'ElevationGained' },
      { accessType: 'read', recordType: 'FloorsClimbed' },
    ]);
    expect(saveHealthPreference).toHaveBeenCalledWith(
      'healthPermissionsVersion',
      6
    );
  });
});

describe('v5 -> v6 workout enrichment permission migration', () => {
  const exerciseCorePermissions = [
    { accessType: 'read' as const, recordType: 'ExerciseSession' },
    { accessType: 'read' as const, recordType: 'ActiveCaloriesBurned' },
    { accessType: 'read' as const, recordType: 'TotalCaloriesBurned' },
  ];
  const exerciseOptionalPermissions = [
    { accessType: 'read' as const, recordType: 'BasalMetabolicRate' },
    { accessType: 'read' as const, recordType: 'ElevationGained' },
    { accessType: 'read' as const, recordType: 'FloorsClimbed' },
  ];
  const metrics = [
    {
      stateKey: 'isExerciseSessionSyncEnabled',
      permissions: exerciseCorePermissions,
      optionalPermissions: exerciseOptionalPermissions,
    },
    {
      stateKey: 'isStepsSyncEnabled',
      permissions: [{ accessType: 'read' as const, recordType: 'Steps' }],
    },
  ];

  it('offers optional enrichment grants once to a v5 exerciseSession install and does not re-prompt if declined', async () => {
    let storedVersion: number | null = 5;
    const loadHealthPreference = jest.fn(
      async <T>() => storedVersion as T | null
    );
    const saveHealthPreference = jest.fn(
      async (_key: string, value: unknown) => {
        storedVersion = value as number;
      }
    );
    const getGrantedHealthPermissions = jest
      .fn()
      .mockResolvedValue(exerciseCorePermissions);
    const requestHealthPermissions = jest.fn();
    // User declines BasalMetabolicRate, ElevationGained, and FloorsClimbed
    // while keeping core ExerciseSession permissions granted.
    const requestGrantedHealthPermissions = jest
      .fn()
      .mockResolvedValue(exerciseCorePermissions);

    const firstResult = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: { isExerciseSessionSyncEnabled: true },
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      getGrantedHealthPermissions,
      requestHealthPermissions,
      requestGrantedHealthPermissions,
      logTag: '[HealthConnectService]',
    });

    expect(firstResult).toBe(true);
    expect(getGrantedHealthPermissions).toHaveBeenCalledTimes(1);
    expect(requestGrantedHealthPermissions).toHaveBeenCalledTimes(1);
    expect(requestGrantedHealthPermissions).toHaveBeenCalledWith([
      ...exerciseCorePermissions,
      ...exerciseOptionalPermissions,
    ]);
    expect(requestHealthPermissions).not.toHaveBeenCalled();
    expect(saveHealthPreference).toHaveBeenCalledWith(
      'healthPermissionsVersion',
      6
    );
    expect(storedVersion).toBe(6);

    // Subsequent SyncScreen open must not query or re-prompt.
    const secondResult = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: { isExerciseSessionSyncEnabled: true },
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      getGrantedHealthPermissions,
      requestHealthPermissions,
      requestGrantedHealthPermissions,
      logTag: '[HealthConnectService]',
    });

    expect(secondResult).toBe(true);
    expect(getGrantedHealthPermissions).toHaveBeenCalledTimes(1);
    expect(requestGrantedHealthPermissions).toHaveBeenCalledTimes(1);
    expect(saveHealthPreference).toHaveBeenCalledTimes(1);
  });

  it('silently advances a v5 install without exerciseSession enabled when its enabled grants are already present', async () => {
    const loadHealthPreference = jest.fn().mockResolvedValue(5);
    const saveHealthPreference = jest.fn().mockResolvedValue(undefined);
    const getGrantedHealthPermissions = jest
      .fn()
      .mockResolvedValue([{ accessType: 'read', recordType: 'Steps' }]);
    const requestHealthPermissions = jest.fn();
    const requestGrantedHealthPermissions = jest.fn();

    const result = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: {
        isExerciseSessionSyncEnabled: false,
        isStepsSyncEnabled: true,
      },
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      getGrantedHealthPermissions,
      requestHealthPermissions,
      requestGrantedHealthPermissions,
      logTag: '[HealthConnectService]',
    });

    expect(result).toBe(true);
    expect(getGrantedHealthPermissions).toHaveBeenCalledTimes(1);
    expect(requestGrantedHealthPermissions).not.toHaveBeenCalled();
    expect(requestHealthPermissions).not.toHaveBeenCalled();
    expect(saveHealthPreference).toHaveBeenCalledWith(
      'healthPermissionsVersion',
      6
    );
  });

  it('does not advance to v6 when a required exerciseSession grant is missing after prompting', async () => {
    const loadHealthPreference = jest.fn().mockResolvedValue(5);
    const saveHealthPreference = jest.fn().mockResolvedValue(undefined);
    const getGrantedHealthPermissions = jest
      .fn()
      .mockResolvedValue(exerciseCorePermissions);
    const requestGrantedHealthPermissions = jest
      .fn()
      .mockResolvedValue([exerciseCorePermissions[0]]);

    const result = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: { isExerciseSessionSyncEnabled: true },
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      getGrantedHealthPermissions,
      requestHealthPermissions: jest.fn(),
      requestGrantedHealthPermissions,
      logTag: '[HealthConnectService]',
    });

    expect(result).toBe(false);
    expect(requestGrantedHealthPermissions).toHaveBeenCalledTimes(1);
    expect(saveHealthPreference).not.toHaveBeenCalled();
  });

  it('retries later without prompting when checking existing grants fails', async () => {
    const loadHealthPreference = jest.fn().mockResolvedValue(5);
    const saveHealthPreference = jest.fn().mockResolvedValue(undefined);
    const getGrantedHealthPermissions = jest
      .fn()
      .mockRejectedValue(new Error('Health Connect unavailable'));
    const requestGrantedHealthPermissions = jest.fn();

    const result = await migrateEnabledMetricPermissionsIfNeeded({
      healthMetricStates: { isStepsSyncEnabled: true },
      metrics,
      loadHealthPreference,
      saveHealthPreference,
      getGrantedHealthPermissions,
      requestHealthPermissions: jest.fn(),
      requestGrantedHealthPermissions,
      logTag: '[HealthConnectService]',
    });

    expect(result).toBe(false);
    expect(requestGrantedHealthPermissions).not.toHaveBeenCalled();
    expect(saveHealthPreference).not.toHaveBeenCalled();
  });
});
