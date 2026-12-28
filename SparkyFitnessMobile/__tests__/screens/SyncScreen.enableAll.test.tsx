import React from 'react';
import { Alert, Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import SyncScreen from '../../src/screens/SyncScreen';
import DateRangeSheet from '../../src/components/DateRangeSheet';
import { HEALTH_METRICS } from '../../src/HealthMetrics';
import { healthMetricPermissions } from '../../src/utils/healthPermissionGrants';
import { initializeI18n } from '../../src/localization/i18n';
import {
  loadAllEnabledPermissions,
  loadHealthPreference,
  requestGrantedHealthPermissions,
  saveHealthPreference,
} from '../../src/services/healthConnectService';
import type { PermissionRequest } from '../../src/types/healthRecords';

jest.mock('../../src/services/healthConnectService', () => ({
  initHealthConnect: jest.fn().mockResolvedValue(true),
  loadHealthPreference: jest.fn().mockResolvedValue(false),
  saveHealthPreference: jest.fn().mockResolvedValue(undefined),
  requestHealthPermissions: jest.fn().mockResolvedValue(true),
  requestGrantedHealthPermissions: jest.fn(),
  refreshEnabledMetricPermissions: jest.fn().mockResolvedValue(undefined),
  loadAllEnabledPermissions: jest.fn().mockResolvedValue([]),
  enableBackgroundDeliveryForMetric: jest.fn().mockResolvedValue(undefined),
  disableBackgroundDeliveryForMetric: jest.fn().mockResolvedValue(undefined),
  setupBackgroundDeliveryForEnabledMetrics: jest
    .fn()
    .mockResolvedValue(undefined),
  disableAllBackgroundDelivery: jest.fn().mockResolvedValue(undefined),
  cleanupAllSubscriptions: jest.fn(),
  refreshSubscriptions: jest.fn(),
  startObservers: jest.fn(),
  stopObservers: jest.fn(),
}));

jest.mock('../../src/services/backgroundSyncService', () => ({
  configureBackgroundSync: jest.fn().mockResolvedValue(undefined),
  stopBackgroundSync: jest.fn().mockResolvedValue(undefined),
  performBackgroundSync: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/services/storage', () => ({
  saveTimeRange: jest.fn().mockResolvedValue(undefined),
  loadTimeRange: jest.fn().mockResolvedValue('3d'),
  loadLastSyncedTime: jest.fn().mockResolvedValue(null),
  loadBackgroundSyncEnabled: jest.fn().mockResolvedValue(false),
  saveBackgroundSyncEnabled: jest.fn().mockResolvedValue(undefined),
  saveSyncOnOpenEnabled: jest.fn().mockResolvedValue(undefined),
  loadSyncOnOpenEnabled: jest.fn().mockResolvedValue(false),
  saveCollapsedCategories: jest.fn().mockResolvedValue(undefined),
  loadCollapsedCategories: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../src/services/healthDataDisplay', () => ({
  NO_DATA_DISPLAY: '--',
  fetchHealthDisplayData: jest.fn().mockResolvedValue({}),
}));

jest.mock('../../src/services/api/healthDataApi', () => ({
  InsecureServerUrlError: class InsecureServerUrlError extends Error {},
  serverSupportsMedicationSync: jest.fn().mockResolvedValue(true),
}));

jest.mock('../../src/services/writeback', () => ({
  removeWrittenData: jest.fn().mockResolvedValue({ ok: true }),
}));

jest.mock('../../src/services/shared/enrichedSessionCache', () => ({
  hasAnyEnrichedSessions: jest.fn().mockResolvedValue(false),
}));

jest.mock('../../src/services/healthDiagnosticService', () => ({
  shareHealthDiagnosticReport: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

jest.mock('../../src/hooks', () => ({
  useSyncHealthData: () => ({ mutate: jest.fn(), isPending: false }),
  usePreferences: () => ({ preferences: null }),
}));

jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@react-navigation/native', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
    useFocusEffect: (effect: () => void) => {
      ReactActual.useEffect(effect, [effect]);
    },
  };
});

jest.mock('../../src/components/DateRangeSheet', () => {
  const { forwardRef } = require('react');
  return { __esModule: true, default: forwardRef(() => null) };
});

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});

const mockRequestGranted = requestGrantedHealthPermissions as jest.Mock;
const mockLoadAllEnabled = loadAllEnabledPermissions as jest.Mock;
const mockLoadPreference = loadHealthPreference as jest.Mock;
const mockSavePreference = saveHealthPreference as jest.Mock;

const navigation = { navigate: jest.fn(), goBack: jest.fn() };

const allPermissions = (): PermissionRequest[] =>
  HEALTH_METRICS.flatMap((metric) => healthMetricPermissions(metric));

const OPTIONAL_WORKOUT_ENRICHMENT_TYPES = new Set([
  'BasalMetabolicRate',
  'ElevationGained',
  'FloorsClimbed',
]);

const isHeartRate = (permission: PermissionRequest): boolean =>
  permission.recordType === 'HeartRate' && permission.accessType === 'read';

const metricSwitch = (label: string) =>
  screen.getByLabelText(`Sync ${label}`, { exact: true });

// React Native exposes the native switch state as "on" on Android and "value" on iOS.
const switchValue = ({ props }: ReturnType<typeof metricSwitch>): boolean =>
  props.value ?? props.on;

const pressEnableAll = async (): Promise<void> => {
  await act(async () => {
    fireEvent(
      screen.getByLabelText('Enable All Health Metrics'),
      'valueChange',
      true
    );
  });
};

const savedPreference = (preferenceKey: string): unknown =>
  mockSavePreference.mock.calls.find(([key]) => key === preferenceKey)?.[1];

describe('SyncScreen Enable All Health Metrics', () => {
  let alertSpy: jest.SpyInstance;

  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(
      <SyncScreen {...({ navigation, route: { params: {} } } as never)} />
    );
    // Let the focus-time initialization (preference loads) settle.
    await act(async () => {});
  });

  afterEach(() => {
    alertSpy.mockRestore();
  });

  test('warns that date-range removal leaves sync enabled', () => {
    const sheet = screen.UNSAFE_getByType(DateRangeSheet);
    expect(sheet.props.description).toContain(
      'does not disable synchronization'
    );
    expect(sheet.props.description).toContain('may be exported again');
  });

  test('keeps the metrics whose permissions were granted and warns on a partial grant', async () => {
    mockRequestGranted.mockResolvedValue(
      allPermissions().filter((permission) => !isHeartRate(permission))
    );

    await pressEnableAll();

    expect(mockRequestGranted).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith(
      'Permissions Required',
      expect.stringContaining('Some permissions were not granted')
    );

    // Granted metrics stay on.
    expect(switchValue(metricSwitch('Steps'))).toBe(true);
    expect(switchValue(metricSwitch('Weight'))).toBe(true);
    // Heart Rate was declined, and Exercise Session also needs it.
    expect(switchValue(metricSwitch('Heart Rate'))).toBe(false);
    expect(switchValue(metricSwitch('Exercise Session'))).toBe(false);
    // Not everything is on, so Enable All itself reads as off.
    expect(
      switchValue(screen.getByLabelText('Enable All Health Metrics'))
    ).toBe(false);

    // The same states are what the screen persists.
    expect(mockSavePreference).toHaveBeenCalledTimes(HEALTH_METRICS.length);
    const stepsMetric = HEALTH_METRICS.find((m) => m.id === 'steps');
    const heartRateMetric = HEALTH_METRICS.find((m) => m.id === 'heartRate');
    const exerciseMetric = HEALTH_METRICS.find(
      (m) => m.id === 'exerciseSession'
    );
    expect(savedPreference(stepsMetric!.preferenceKey)).toBe(true);
    expect(savedPreference(heartRateMetric!.preferenceKey)).toBe(false);
    expect(savedPreference(exerciseMetric!.preferenceKey)).toBe(false);
  });

  test('turns every metric on without an alert when everything is granted', async () => {
    mockRequestGranted.mockResolvedValue(allPermissions());

    await pressEnableAll();

    expect(alertSpy).not.toHaveBeenCalled();
    for (const metric of HEALTH_METRICS) {
      expect(savedPreference(metric.preferenceKey)).toBe(true);
    }
    expect(switchValue(metricSwitch('Steps'))).toBe(true);
    expect(switchValue(metricSwitch('Heart Rate'))).toBe(true);
    expect(switchValue(metricSwitch('Exercise Session'))).toBe(true);
    expect(
      switchValue(screen.getByLabelText('Enable All Health Metrics'))
    ).toBe(true);
  });
});

describe('SyncScreen Enable All with a declined write-back permission', () => {
  let alertSpy: jest.SpyInstance;

  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockLoadPreference.mockImplementation(
      async (key: string) => key === 'writebackNutritionEnabled'
    );
    render(
      <SyncScreen {...({ navigation, route: { params: {} } } as never)} />
    );
    await act(async () => {});
  });

  afterEach(() => {
    alertSpy.mockRestore();
    mockLoadPreference.mockReset();
    mockLoadPreference.mockResolvedValue(false);
  });

  test('says only write-back was declined and keeps every read metric on', async () => {
    mockRequestGranted.mockResolvedValue(allPermissions());

    await pressEnableAll();

    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith(
      'Permissions Required',
      expect.stringMatching(
        /^Every metric will sync\. To write your data back, grant the missing permissions in .+\.$/
      )
    );
    for (const metric of HEALTH_METRICS) {
      expect(savedPreference(metric.preferenceKey)).toBe(true);
    }
    expect(switchValue(metricSwitch('Steps'))).toBe(true);
    expect(switchValue(metricSwitch('Heart Rate'))).toBe(true);
  });
});

describe('SyncScreen optional workout enrichment permissions', () => {
  let alertSpy: jest.SpyInstance;
  const exerciseMetric = HEALTH_METRICS.find(
    (metric) => metric.id === 'exerciseSession'
  )!;
  const weightMetric = HEALTH_METRICS.find((metric) => metric.id === 'weight')!;

  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockLoadAllEnabled.mockResolvedValue([]);
    mockLoadPreference.mockResolvedValue(false);
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    alertSpy.mockRestore();
  });

  test.each([false, true])(
    'warns only for write-only Weight access on Android (read granted: %s)',
    async (read) => {
      const os = Platform.OS;
      Object.defineProperty(Platform, 'OS', {
        configurable: true,
        value: 'android',
      });
      try {
        render(
          <SyncScreen {...({ navigation, route: { params: {} } } as never)} />
        );
        await act(async () => {});
        const permissions = [{ recordType: 'Weight', accessType: 'write' }];
        if (read)
          permissions.push({ recordType: 'Weight', accessType: 'read' });
        mockRequestGranted.mockResolvedValue(permissions);
        const toggle = screen.getByLabelText('Write Weight to Health Connect');
        await act(async () => fireEvent(toggle, 'valueChange', true));
        expect(savedPreference('writebackWeightEnabled')).toBe(true);
        expect(mockSavePreference).not.toHaveBeenCalledWith(
          'writebackWeightEnabled',
          false
        );
        if (read) expect(alertSpy).not.toHaveBeenCalled();
        else
          expect(alertSpy).toHaveBeenCalledWith(
            'Duplicate entries are possible',
            expect.stringContaining(
              'SparkyFitness can write Weight to Health Connect.'
            )
          );
      } finally {
        Object.defineProperty(Platform, 'OS', {
          configurable: true,
          value: os,
        });
      }
    }
  );

  test('enables Exercise Session individually when core permissions are granted and optional enrichment permissions are declined', async () => {
    render(
      <SyncScreen {...({ navigation, route: { params: {} } } as never)} />
    );
    await act(async () => {});

    mockRequestGranted.mockResolvedValue(exerciseMetric.permissions);

    await act(async () => {
      fireEvent(metricSwitch('Exercise Session'), 'valueChange', true);
    });

    expect(mockRequestGranted).toHaveBeenCalledTimes(1);
    const requested = mockRequestGranted.mock
      .calls[0][0] as PermissionRequest[];
    // Still offers the optional enrichment permissions on the sheet.
    expect(requested).toEqual(
      expect.arrayContaining([
        { accessType: 'read', recordType: 'BasalMetabolicRate' },
        { accessType: 'read', recordType: 'ElevationGained' },
        { accessType: 'read', recordType: 'FloorsClimbed' },
      ])
    );
    expect(alertSpy).not.toHaveBeenCalled();
    expect(switchValue(metricSwitch('Exercise Session'))).toBe(true);
    expect(savedPreference(exerciseMetric.preferenceKey)).toBe(true);
  });

  test('enables unrelated read metrics when Exercise Session is already enabled without optional enrichment permissions', async () => {
    mockLoadPreference.mockImplementation(
      async (key: string) => key === exerciseMetric.preferenceKey
    );
    mockLoadAllEnabled.mockResolvedValue(
      healthMetricPermissions(exerciseMetric)
    );

    render(
      <SyncScreen {...({ navigation, route: { params: {} } } as never)} />
    );
    await act(async () => {});

    // User grants Weight and core Exercise Session permissions, but still
    // declines BasalMetabolicRate, ElevationGained, and FloorsClimbed.
    mockRequestGranted.mockResolvedValue([
      ...exerciseMetric.permissions,
      ...weightMetric.permissions,
    ]);

    await act(async () => {
      fireEvent(metricSwitch('Weight'), 'valueChange', true);
    });

    expect(alertSpy).not.toHaveBeenCalled();
    expect(switchValue(metricSwitch('Weight'))).toBe(true);
    expect(savedPreference(weightMetric.preferenceKey)).toBe(true);
  });

  test('Enable All still enables Exercise Session when BasalMetabolicRate, ElevationGained, and FloorsClimbed are declined', async () => {
    render(
      <SyncScreen {...({ navigation, route: { params: {} } } as never)} />
    );
    await act(async () => {});

    mockRequestGranted.mockResolvedValue(
      allPermissions().filter(
        (permission) =>
          !OPTIONAL_WORKOUT_ENRICHMENT_TYPES.has(permission.recordType)
      )
    );

    await pressEnableAll();

    expect(switchValue(metricSwitch('Exercise Session'))).toBe(true);
    expect(savedPreference(exerciseMetric.preferenceKey)).toBe(true);
    expect(switchValue(metricSwitch('Steps'))).toBe(true);
    expect(switchValue(metricSwitch('Weight'))).toBe(true);
  });
});
