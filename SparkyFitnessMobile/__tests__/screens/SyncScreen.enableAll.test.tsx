import { hasAnyEnrichedSessions } from '../../src/services/shared/enrichedSessionCache';
import { loadLastSyncedTime } from '../../src/services/storage';
import { fetchHealthDisplayData } from '../../src/services/healthDataDisplay';
import { writebackAccount } from '../../src/services/shared/writebackAccount';
import { importDecision } from '../../src/services/shared/importDestination';
import { WRITEBACK_METRICS } from '../../src/WritebackMetrics';
import React from 'react';
import { Alert, DeviceEventEmitter, Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import HealthDataWriteback from '../../src/components/HealthDataWriteback';
import { notifyAccountChanged } from '../../src/offline/events';
import { removeWrittenData } from '../../src/services/writeback';
import SyncScreen from '../../src/screens/SyncScreen';
import DateRangeSheet from '../../src/components/DateRangeSheet';
import { HEALTH_METRICS } from '../../src/HealthMetrics';
import { healthMetricPermissions } from '../../src/utils/healthPermissionGrants';
import { initializeI18n } from '../../src/localization/i18n';
import {
  loadAllEnabledPermissions,
  refreshEnabledMetricPermissions,
  refreshSubscriptions,
  loadHealthPreference,
  requestGrantedHealthPermissions,
  saveHealthPreference,
} from '../../src/services/healthConnectService';
import type { PermissionRequest } from '../../src/types/healthRecords';

jest.mock('../../src/services/shared/importDestination', () => ({
  importDecision: jest.fn(async () => 'pending'),
}));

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

const mockRunSync = jest.fn();
let mockSyncSuccess: (timestamp: string) => void;
jest.mock('../../src/hooks', () => ({
  useSyncHealthData: ({ onSuccess }: { onSuccess: typeof mockSyncSuccess }) => {
    mockSyncSuccess = onSuccess;
    return { mutate: mockRunSync, isPending: false };
  },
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

// React Native exposes the switch as "on" on Android and "value" on iOS.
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

describe('SyncScreen manual sync', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  test.each(['before the press', 'during the cache lookup'])(
    'reloads and requires a new press when credentials go stale %s',
    async (when) => {
      jest.clearAllMocks();
      let current = true;
      jest.mocked(writebackAccount).mockResolvedValueOnce({
        key: (name) => 'old:' + name,
        importKey: (name) => 'old:' + name,
        current: () => current,
        check: () => {},
      });
      render(
        <SyncScreen {...({ navigation, route: { params: {} } } as never)} />
      );
      await act(async () => {});

      // A failed credential save can invalidate the owner without an account event.
      if (when === 'before the press') current = false;
      else {
        jest.mocked(hasAnyEnrichedSessions).mockImplementationOnce(async () => {
          current = false;
          return false;
        });
      }
      const pressSync = () => fireEvent.press(screen.getByText('Sync Now'));
      await act(async () => {
        pressSync();
      });
      expect(writebackAccount).toHaveBeenCalledTimes(2);
      expect(mockRunSync).not.toHaveBeenCalled();

      await act(async () => {
        pressSync();
      });
      expect(hasAnyEnrichedSessions).toHaveBeenLastCalledWith('');
      expect(mockRunSync).toHaveBeenCalledTimes(1);
    }
  );
});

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

  test('withholds paused workout reads until the destination is approved', async () => {
    mockLoadPreference.mockImplementation(
      async (key: string) => key === 'syncExerciseSessionEnabled'
    );
    try {
      jest.mocked(importDecision).mockResolvedValueOnce('declined');
      await act(async () => {
        DeviceEventEmitter.emit('healthImportDecisionChanged');
      });
      expect(refreshEnabledMetricPermissions).toHaveBeenLastCalledWith(
        null,
        expect.any(Object)
      );
      jest.mocked(importDecision).mockResolvedValueOnce('allowed');
      await act(async () => {
        DeviceEventEmitter.emit('healthImportDecisionChanged');
      });
      expect(refreshEnabledMetricPermissions).toHaveBeenLastCalledWith(
        expect.objectContaining({ isExerciseSessionSyncEnabled: true }),
        expect.any(Object)
      );
    } finally {
      mockLoadPreference.mockResolvedValue(false);
    }
  });

  test('keeps a paused phone selection visible and offers a way to review it', async () => {
    const review = jest.fn();
    const listener = DeviceEventEmitter.addListener(
      'reviewHealthImports',
      review
    );
    try {
      mockRequestGranted.mockResolvedValue(allPermissions());
      await act(async () =>
        fireEvent(metricSwitch('Weight'), 'valueChange', true)
      );
      expect(savedPreference('syncWeightEnabled')).toBe(true);
      expect(screen.getByText('Health imports are off')).toBeTruthy();
      expect(screen.getByText('Only enabled exports will run')).toBeTruthy();
      expect(screen.getByText('Sync Now')).toBeDisabled();
      expect(switchValue(metricSwitch('Weight'))).toBe(true);
      expect(review).toHaveBeenCalledTimes(1);
      fireEvent.press(screen.getByText('Review and enable imports'));
      expect(review).toHaveBeenCalledTimes(2);
    } finally {
      listener.remove();
    }
  });

  test('shows a new sync time even when the previous timestamp was unavailable', async () => {
    jest.mocked(loadLastSyncedTime).mockResolvedValueOnce(undefined);
    await act(async () => {
      notifyAccountChanged();
    });
    expect(screen.queryByText(/Last synced:/i)).toBeNull();
    await act(async () => {
      mockSyncSuccess(new Date().toISOString());
    });
    expect(screen.getByText(/Last synced:/i)).toBeTruthy();
  });

  test('reloads the preview on a profile switch even when range and units are unchanged', async () => {
    const read = jest.mocked(fetchHealthDisplayData);
    expect(read).toHaveBeenCalled();
    read.mockClear();
    await act(async () => {
      notifyAccountChanged();
    });
    expect(read).toHaveBeenCalled();
  });

  test('reconciles subscriptions with the verified owner after a partial bulk save', async () => {
    mockRequestGranted.mockResolvedValue(allPermissions());
    mockSavePreference.mockRejectedValueOnce(new Error('storage full'));
    await pressEnableAll();
    expect(mockSavePreference.mock.calls.length).toBeGreaterThan(1);
    expect(refreshSubscriptions).toHaveBeenCalledWith(
      expect.objectContaining({ importKey: expect.any(Function) })
    );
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

  test('ignores a range confirmation after changing accounts', async () => {
    const panel = () => screen.UNSAFE_getByType(HealthDataWriteback).props;
    panel().onRemoveDateRange();
    await act(async () => {
      notifyAccountChanged();
    });
    const sheet = screen.UNSAFE_getByType(DateRangeSheet);
    await act(async () => {
      sheet.props.onConfirm('2026-01-01', '2026-01-02');
    });
    expect(removeWrittenData).not.toHaveBeenCalled();
    panel().onRemoveDateRange();
    await act(async () => {
      sheet.props.onConfirm('2026-01-01', '2026-01-02');
    });
    expect(removeWrittenData).toHaveBeenCalledTimes(1);
  });

  test('blocks switches and a second removal until the persisted settings have reloaded', async () => {
    const panel = () => screen.UNSAFE_getByType(HealthDataWriteback).props;
    let finish!: (value: { ok: boolean }) => void;
    (removeWrittenData as jest.Mock).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    panel().onRemoveAllData();
    const confirm = alertSpy.mock.calls.at(-1)?.[2].at(-1).onPress;
    await act(async () => {
      void confirm();
    });
    expect(panel().disabled).toBe(true);
    await act(async () => {
      await panel().handleToggleWriteback(WRITEBACK_METRICS[0], true);
      await confirm();
    });
    expect(removeWrittenData).toHaveBeenCalledTimes(1);
    expect(mockSavePreference).not.toHaveBeenCalled();
    mockLoadPreference.mockImplementation(
      async (key: string) => key === 'writebackWeightEnabled'
    );
    await act(async () => {
      finish({ ok: true });
    });
    expect(panel().disabled).toBe(false);
    expect(panel().writebackStates.nutrition).toBe(false);
    expect(panel().writebackStates.weight).toBe(true);
  });

  test('a delayed reload recovers a failed opt-out without undoing a later opt-in', async () => {
    const panel = () => screen.UNSAFE_getByType(HealthDataWriteback).props;
    const weight = WRITEBACK_METRICS.find((metric) => metric.id === 'weight')!;
    const nutrition = WRITEBACK_METRICS.find(
      (metric) => metric.id === 'nutrition'
    )!;
    expect(panel().writebackStates.nutrition).toBe(true);
    jest.mocked(refreshEnabledMetricPermissions).mockClear();

    // Storage rejected the opt-out. Hold its recovery read until Weight
    // has been granted and persisted, then return the pre-edit value.
    let finish!: (enabled: boolean) => void;
    mockLoadPreference.mockImplementation(async (key: string) =>
      key === weight.preferenceKey
        ? new Promise<boolean>((resolve) => {
            finish = resolve;
          })
        : key === nutrition.preferenceKey
    );
    mockSavePreference.mockRejectedValueOnce(new Error('storage busy'));
    await act(async () => panel().handleToggleWriteback(nutrition, false));
    expect(panel().writebackStates.nutrition).toBe(false);
    expect(finish).toBeDefined();
    mockRequestGranted.mockResolvedValueOnce([weight.permission]);
    await act(async () => panel().handleToggleWriteback(weight, true));
    expect(mockSavePreference).toHaveBeenCalledWith(weight.preferenceKey, true);
    expect(panel().writebackStates.weight).toBe(true);
    mockLoadPreference.mockResolvedValue(false);
    await act(async () => finish(false));
    expect(panel().writebackStates).toMatchObject({
      weight: true,
      nutrition: true,
    });
    expect(refreshEnabledMetricPermissions).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ weight: false })
    );
  });

  test('only local storage blocks opting out while identity is pending, and a late answer preserves the edit', async () => {
    let finishLocal!: (value: boolean) => void;
    const weight = new Promise<boolean>((resolve) => {
      finishLocal = resolve;
    });
    mockLoadPreference.mockImplementation(async (key: string) =>
      key === 'syncWeightEnabled' ? weight : false
    );
    let finishIdentity!: () => void;
    jest.mocked(writebackAccount).mockReturnValueOnce(
      new Promise((resolve) => {
        finishIdentity = () =>
          resolve({
            key: (k) => 'A:' + k,
            importKey: (k) => 'A:' + k,
            current: () => true,
            check: () => {},
          });
      })
    );
    jest.mocked(importDecision).mockResolvedValueOnce('allowed');
    jest.mocked(refreshEnabledMetricPermissions).mockClear();
    await act(async () => {
      notifyAccountChanged();
    });
    expect(metricSwitch('Weight')).toBeDisabled();
    await act(async () => finishLocal(true));
    expect(switchValue(metricSwitch('Weight'))).toBe(true);
    expect(metricSwitch('Weight')).toBeEnabled();
    expect(metricSwitch('Steps')).toBeDisabled();
    expect(screen.getByText('Sync Now')).toBeDisabled();
    await act(async () =>
      fireEvent(metricSwitch('Weight'), 'valueChange', false)
    );
    expect(savedPreference('syncWeightEnabled')).toBe(false);
    expect(switchValue(metricSwitch('Weight'))).toBe(false);
    await act(async () => finishIdentity());
    expect(switchValue(metricSwitch('Weight'))).toBe(false);
    expect(metricSwitch('Steps')).toBeEnabled();
    expect(refreshEnabledMetricPermissions).not.toHaveBeenCalled();
    expect(mockRequestGranted).not.toHaveBeenCalled();
  });

  test('can disable all saved imports offline without requesting permissions', async () => {
    mockLoadPreference.mockResolvedValue(true);
    jest.mocked(writebackAccount).mockResolvedValueOnce(null);
    await act(async () => {
      notifyAccountChanged();
    });
    const all = screen.getByLabelText('Enable All Health Metrics');
    expect(switchValue(all)).toBe(true);
    expect(all).toBeEnabled();
    await act(async () => fireEvent(all, 'valueChange', false));
    for (const metric of HEALTH_METRICS)
      expect(savedPreference(metric.preferenceKey)).toBe(false);
    expect(switchValue(metricSwitch('Weight'))).toBe(false);
    expect(screen.getByLabelText('Enable All Health Metrics')).toBeDisabled();
    expect(screen.getByText('Sync Now')).toBeDisabled();
    expect(mockRequestGranted).not.toHaveBeenCalled();
    expect(refreshSubscriptions).toHaveBeenCalledWith(null);
  });

  test('shows the device selection after verification but keeps imports off until confirmed', async () => {
    let finish!: () => void;
    mockLoadPreference.mockImplementation(
      async (key: string) => key === 'syncWeightEnabled'
    );
    jest.mocked(writebackAccount).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () =>
          resolve({
            key: (k) => 'B:' + k,
            importKey: (k) => 'B:' + k,
            current: () => true,
            check: () => {},
          });
      })
    );
    await act(async () => {
      notifyAccountChanged();
    });
    expect(metricSwitch('Steps')).toBeDisabled();
    expect(screen.getByLabelText('Enable All Health Metrics')).toBeDisabled();
    await act(async () => {
      finish();
    });
    expect(metricSwitch('Steps')).toBeEnabled();
    expect(switchValue(metricSwitch('Weight'))).toBe(true);
    expect(screen.getByText('Health imports are off')).toBeTruthy();
    expect(screen.getByText('Review and enable imports')).toBeTruthy();
  });

  test.each(['failure', 'denied', 'switched', 'granted'])(
    'stores the phone selection only after a grant to the same verified profile (%s)',
    async (outcome) => {
      let current = true;
      jest.mocked(writebackAccount).mockResolvedValueOnce({
        key: (k) => 'A:' + k,
        importKey: (k) => 'A:' + k,
        current: () => current,
        check: () => {},
      });
      await act(async () => {
        notifyAccountChanged();
      });
      let finish!: () => void;
      mockRequestGranted.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finish = () =>
              outcome === 'failure'
                ? reject(new Error('offline'))
                : resolve(outcome === 'denied' ? [] : allPermissions());
          })
      );
      await act(async () => {
        fireEvent(metricSwitch('Steps'), 'valueChange', true);
      });
      expect(mockSavePreference).not.toHaveBeenCalled();
      await act(async () => {
        if (outcome === 'switched') {
          current = false;
          notifyAccountChanged();
        }
        finish();
      });
      if (outcome === 'granted')
        expect(mockSavePreference).toHaveBeenCalledWith(
          'syncStepsEnabled',
          true
        );
      else expect(mockSavePreference).not.toHaveBeenCalled();
    }
  );

  test.each(['failure', 'denied', 'switched', 'granted'])(
    'persists an export opt-in only for a completed grant on the same account (%s)',
    async (outcome) => {
      let current = true;
      jest.mocked(writebackAccount).mockResolvedValueOnce({
        key: (k) => 'A:' + k,
        importKey: (k) => 'A:' + k,
        current: () => current,
        check: () => {},
      });
      await act(async () => {
        notifyAccountChanged();
      });
      const weight = WRITEBACK_METRICS.find((m) => m.id === 'weight')!;
      let finish!: () => void;
      mockRequestGranted.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finish = () =>
              outcome === 'failure'
                ? reject(new Error('offline'))
                : resolve(outcome === 'denied' ? [] : [weight.permission]);
          })
      );
      let operation!: Promise<void>;
      await act(async () => {
        operation = screen
          .UNSAFE_getByType(HealthDataWriteback)
          .props.handleToggleWriteback(weight, true);
      });
      expect(mockSavePreference).not.toHaveBeenCalled();
      await act(async () => {
        if (outcome === 'switched') {
          current = false;
          notifyAccountChanged();
        }
        finish();
        await operation;
      });
      if (outcome === 'granted')
        expect(mockSavePreference).toHaveBeenCalledWith(
          'A:' + weight.preferenceKey,
          true
        );
      else expect(mockSavePreference).not.toHaveBeenCalled();
    }
  );

  test('changing profiles during an import preference save does not report a denied read', async () => {
    let active = true;
    jest.mocked(writebackAccount).mockResolvedValueOnce({
      key: (k) => 'A:' + k,
      importKey: (k) => 'A:' + k,
      current: () => active,
      check: () => {
        if (!active) throw new Error('Writeback account changed');
      },
    });
    await act(async () => {
      notifyAccountChanged();
    });
    let finish!: () => void;
    mockSavePreference.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    mockLoadAllEnabled.mockImplementationOnce(async (owner) => {
      owner?.check();
      return [];
    });
    mockRequestGranted.mockResolvedValue(allPermissions());
    await act(async () => {
      fireEvent(metricSwitch('Steps'), 'valueChange', true);
    });
    active = false;
    mockLoadPreference.mockImplementation(
      async (key: string) => key === 'syncStepsEnabled'
    );
    await act(async () => {
      notifyAccountChanged();
      finish();
    });
    expect(mockRequestGranted).toHaveBeenCalledWith(
      expect.arrayContaining([{ accessType: 'read', recordType: 'Steps' }]),
      expect.anything()
    );
    expect(mockSavePreference).not.toHaveBeenCalledWith(
      'syncStepsEnabled',
      false
    );
    expect(switchValue(metricSwitch('Steps'))).toBe(true);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  test('an incomplete local inventory cannot trigger automatic repair', async () => {
    jest.mocked(refreshEnabledMetricPermissions).mockClear();
    mockLoadPreference.mockRejectedValueOnce(new Error('storage unavailable'));
    await act(async () => {
      notifyAccountChanged();
    });
    expect(refreshEnabledMetricPermissions).not.toHaveBeenCalled();
    expect(metricSwitch('Steps')).toBeDisabled();
  });

  test('an unavailable profile blocks both automatic repair and Enable All', async () => {
    jest.mocked(refreshEnabledMetricPermissions).mockClear();
    mockLoadPreference.mockImplementation(
      async (key: string) => key === 'syncWeightEnabled'
    );
    jest.mocked(writebackAccount).mockResolvedValueOnce(null);
    await act(async () => {
      notifyAccountChanged();
    });
    expect(refreshEnabledMetricPermissions).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Enable All Health Metrics')).toBeDisabled();
    await pressEnableAll();
    expect(mockRequestGranted).not.toHaveBeenCalled();
    expect(mockSavePreference).not.toHaveBeenCalled();
    expect(switchValue(metricSwitch('Weight'))).toBe(true);
    expect(metricSwitch('Weight')).toBeEnabled();
    expect(screen.queryByText('Review and enable imports')).toBeNull();
    await act(async () =>
      fireEvent(metricSwitch('Weight'), 'valueChange', false)
    );
    expect(savedPreference('syncWeightEnabled')).toBe(false);
    expect(switchValue(metricSwitch('Weight'))).toBe(false);
    expect(metricSwitch('Weight')).toBeDisabled();
    expect(refreshSubscriptions).toHaveBeenCalledWith(null, {
      recordType: 'Weight',
      enabled: false,
    });
  });

  test('reloads switches when removal fails before turning writeback off', async () => {
    const panel = () => screen.UNSAFE_getByType(HealthDataWriteback).props;
    (removeWrittenData as jest.Mock).mockResolvedValueOnce({ ok: false });
    panel().onRemoveAllData();
    const buttons = alertSpy.mock.calls.at(-1)?.[2];
    await act(async () => {
      await buttons.at(-1).onPress();
    });
    expect(removeWrittenData).toHaveBeenCalledTimes(1);
    expect(panel().writebackStates.nutrition).toBe(true);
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

jest.mock('../../src/services/shared/writebackAccount', () => ({
  resetEmptyBodyDays: jest.fn(),
  writebackAccount: jest.fn(async () => ({
    key: (name: string) => name,
    importKey: (name: string) => name,
    current: () => true,
    check: () => {},
  })),
}));
