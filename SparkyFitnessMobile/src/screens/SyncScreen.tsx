import { subscribeAccountChanged } from '../offline/events';
import {
  resetEmptyBodyDays,
  writebackAccount,
  type WritebackAccount,
} from '../services/shared/writebackAccount';
import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useAppLocale } from '../localization';
import {
  View,
  Text,
  Image,
  ScrollView,
  Platform,
  Alert,
  ActivityIndicator,
  AppState,
} from 'react-native';
import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import SettingsRow from '../components/SettingsRow';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import SyncFrequency from '../components/SyncFrequency';
import SyncOnOpen from '../components/SyncOnOpen';
import HealthDataSync from '../components/HealthDataSync';
import HealthDataWriteback from '../components/HealthDataWriteback';
import HealthSyncUpgradeNotice from '../components/HealthSyncUpgradeNotice';
import {
  WRITEBACK_METRICS,
  missingRequiredWritebackPermissions,
  writebackMetricPermissions,
  type WritebackMetric,
  type WritebackDateRange,
} from '../WritebackMetrics';
import { hasAnyEnrichedSessions } from '../services/shared/enrichedSessionCache';
import HealthSourceLabel from '../components/HealthSourceLabel';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import BottomSheetPicker from '../components/BottomSheetPicker';
import { useFocusEffect } from '@react-navigation/native';
import {
  initHealthConnect,
  loadHealthPreference,
  saveHealthPreference,
  requestHealthPermissions,
  requestGrantedHealthPermissions,
  refreshEnabledMetricPermissions,
  loadAllEnabledPermissions,
  enableBackgroundDeliveryForMetric,
  disableBackgroundDeliveryForMetric,
  setupBackgroundDeliveryForEnabledMetrics,
  disableAllBackgroundDelivery,
  cleanupAllSubscriptions,
  refreshSubscriptions,
  startObservers,
  stopObservers,
} from '../services/healthConnectService';
import {
  configureBackgroundSync,
  stopBackgroundSync,
  performBackgroundSync,
} from '../services/backgroundSyncService';
import {
  HEALTH_PREFERENCE_PREFIX,
  removeWrittenData,
} from '../services/writeback';
import DateRangeSheet, {
  type DateRangeSheetRef,
} from '../components/DateRangeSheet';
import Toast from 'react-native-toast-message';
import {
  tryClaimAutoSync,
  isForegroundAutoSyncWindowOpen,
  isSyncClaimed,
} from '../services/autoSyncCoordinator';
import {
  saveTimeRange,
  loadTimeRange,
  loadLastSyncedTime,
  loadBackgroundSyncEnabled,
  saveBackgroundSyncEnabled,
  saveSyncOnOpenEnabled,
  loadSyncOnOpenEnabled,
} from '../services/storage';
import type { TimeRange } from '../services/storage';
import { addLog } from '../services/LogService';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { formatRelativeTime, formatShortDate } from '../utils/dateUtils';
import { getSyncStartDate } from '../utils/syncUtils';
import ActionSheet, {
  type ActionSheetItem,
  type ActionSheetRef,
} from '../components/ActionSheet';
import { getErrorMessage } from '../utils/errors';
import { HEALTH_METRICS, getHealthMetricLabel } from '../HealthMetrics';
import type { HealthMetric } from '../HealthMetrics';
import type {
  HealthMetricStates,
  HealthDataDisplayState,
  PermissionRequest,
} from '../types/healthRecords';
import { useSyncHealthData, usePreferences } from '../hooks';
import type { RootStackScreenProps } from '../types/navigation';
import { fetchHealthDisplayData } from '../services/healthDataDisplay';
import {
  InsecureServerUrlError,
  serverSupportsMedicationSync,
} from '../services/api/healthDataApi';
import {
  healthMetricPermissions,
  metricsCoveredByGrant,
  missingRequiredHealthMetricPermissions,
} from '../utils/healthPermissionGrants';
import { shareHealthDiagnosticReport } from '../services/healthDiagnosticService';
import { useEnergyUnit } from '../hooks/useEnergyUnit';

type SyncScreenProps = RootStackScreenProps<'Sync'>;

interface TimeRangeOption {
  label: string;
  value: TimeRange;
}

async function readWritebackStates(account: WritebackAccount) {
  const states: Record<string, boolean> = {};
  for (const metric of WRITEBACK_METRICS) {
    states[metric.id] =
      (await loadHealthPreference<boolean>(
        account.key(metric.preferenceKey),
        'permission'
      )) === true;
  }
  return states;
}

const SyncScreen: React.FC<SyncScreenProps> = ({ navigation }) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const { preferences } = usePreferences();
  const appLocale = useAppLocale();
  const dateLocale = appLocale;
  const timeRangeOptions = useMemo<TimeRangeOption[]>(
    () => [
      {
        label: t('syncScreen.timeRanges.today', { defaultValue: 'Today' }),
        value: 'today',
      },
      {
        label: t('syncScreen.timeRanges.last24Hours', {
          defaultValue: 'Last 24 Hours',
        }),
        value: '24h',
      },
      {
        label: t('syncScreen.timeRanges.last3Days', {
          defaultValue: 'Last 3 Days',
        }),
        value: '3d',
      },
      {
        label: t('syncScreen.timeRanges.last7Days', {
          defaultValue: 'Last 7 Days',
        }),
        value: '7d',
      },
      {
        label: t('syncScreen.timeRanges.last30Days', {
          defaultValue: 'Last 30 Days',
        }),
        value: '30d',
      },
      {
        label: t('syncScreen.timeRanges.last90Days', {
          defaultValue: 'Last 90 Days',
        }),
        value: '90d',
      },
      {
        label: t('syncScreen.timeRanges.last6Months', {
          defaultValue: 'Last 6 Months',
        }),
        value: '180d',
      },
      {
        label: t('syncScreen.timeRanges.lastYear', {
          defaultValue: 'Last Year',
        }),
        value: '365d',
      },
    ],
    [t]
  );
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const accentPrimary = useCSSVariable('--color-accent-primary') as
    string | undefined;
  const usesNativeHeader = useNativeIOSHeadersActive();
  const [healthMetricStates, setHealthMetricStates] =
    useState<HealthMetricStates>({});
  const [owner, setOwner] = useState<WritebackAccount | null>();
  const initialization = useRef(0);
  const readEdits = useRef(0);
  // Changes since the latest reload began. An older snapshot may still
  // recover a failed save for one metric while another has been edited.
  const writebackEdits = useRef<Record<string, boolean>>({});
  const [readsReady, setReadsReady] = useState(false);
  const rangeEdits = useRef(0);
  const writing = useRef(false);
  const [writebackBusy, setWritebackBusy] = useState(false);
  // A native deletion can outlive several renders. Guard even callbacks
  // already dispatched before React disables the controls.
  const runWritebackAction = async (action: () => Promise<void>) => {
    if (writing.current) return;
    writing.current = true;
    setWritebackBusy(true);
    try {
      await action();
    } finally {
      writing.current = false;
      setWritebackBusy(false);
    }
  };
  const [writebackStates, setWritebackStates] = useState<
    Record<string, boolean>
  >({});
  const publishWriteback = (changes: Record<string, boolean>) => {
    Object.assign(writebackEdits.current, changes);
    setWritebackStates((prev) => ({ ...prev, ...changes }));
  };
  const rangeOwner = useRef<WritebackAccount | null>(null);
  const dateRangeSheetRef = useRef<DateRangeSheetRef>(null);
  const syncChoiceSheetRef = useRef<ActionSheetRef>(null);
  const [isBackgroundSyncEnabled, setIsBackgroundSyncEnabled] =
    useState<boolean>(false);
  const [isSyncOnOpenEnabled, setIsSyncOnOpenEnabled] =
    useState<boolean>(false);
  const [lastSyncedTime, setLastSyncedTime] = useState<string | null>(null);
  const [lastSyncedTimeLoaded, setLastSyncedTimeLoaded] =
    useState<boolean>(false);
  const [isHealthConnectInitialized, setIsHealthConnectInitialized] =
    useState<boolean>(false);
  const [selectedTimeRange, setSelectedTimeRange] = useState<TimeRange>('3d');
  const [healthData, setHealthData] = useState<HealthDataDisplayState>({});
  const [isLoadingHealthData, setIsLoadingHealthData] = useState(true);
  const [healthDataRefreshKey, setHealthDataRefreshKey] = useState(0);
  const isAndroid = Platform.OS === 'android';
  const healthSettingsName = isAndroid
    ? t('syncScreen.healthConnectSettings', {
        defaultValue: 'Health Connect settings',
      })
    : t('syncScreen.healthAppSettings', {
        defaultValue: 'Health app settings',
      });

  const [isSharingReport, setIsSharingReport] = useState(false);
  // A server without the medication handlers would file the records as custom
  // measurements, so the row is disabled with an update hint instead.
  const [medicationSyncUnsupported, setMedicationSyncUnsupported] =
    useState(false);
  const [medicationSyncHint, setMedicationSyncHint] = useState<string | null>(
    null
  );
  const unavailableMetricIds = useMemo(
    () =>
      medicationSyncUnsupported ? new Set(['medications']) : new Set<string>(),
    [medicationSyncUnsupported]
  );

  const isAllMetricsEnabled = useMemo(
    () =>
      HEALTH_METRICS.filter(
        (metric) => !unavailableMetricIds.has(metric.id)
      ).every((metric) => healthMetricStates[metric.stateKey]),
    [healthMetricStates, unavailableMetricIds]
  );

  const syncMutation = useSyncHealthData({
    onSuccess: (newLastSyncedTime) => {
      setLastSyncedTime(newLastSyncedTime);
    },
  });

  const initialize = useCallback(async (): Promise<void> => {
    const request = ++initialization.current;
    setReadsReady(false);
    const reads = readEdits.current;
    writebackEdits.current = {};
    const range = rangeEdits.current;
    const resolving = writebackAccount();
    const initialized = await initHealthConnect();
    if (request !== initialization.current) return;
    if (!initialized) {
      addLog('Health Connect initialization failed.', 'ERROR');
      setHealthData({});
      setIsLoadingHealthData(false);
    }
    setIsHealthConnectInitialized(initialized);

    const loadedTimeRange = await loadTimeRange();
    if (request !== initialization.current) return;
    if (range === rangeEdits.current)
      setSelectedTimeRange(loadedTimeRange ?? '3d');

    // Local read settings are editable while the profile request is pending.
    const newHealthMetricStates: HealthMetricStates = {};
    let readsLoaded = false;
    let account: WritebackAccount | null = null;
    let newWritebackStates: Record<string, boolean> = {};
    try {
      for (const metric of HEALTH_METRICS) {
        const enabled = await loadHealthPreference<boolean>(
          metric.preferenceKey,
          'permission'
        );
        newHealthMetricStates[metric.stateKey] = enabled === true;
      }
      if (request !== initialization.current) return;
      if (reads === readEdits.current)
        setHealthMetricStates(newHealthMetricStates);
      // Only the local snapshot gates read controls. A slow identity
      // request must not block them or overwrite edits made afterwards.
      readsLoaded = true;
      setReadsReady(true);
      account = await resolving;
      if (account) newWritebackStates = await readWritebackStates(account);
    } catch {
      // Only a complete local read snapshot can be repaired independently.
      account = null;
    }
    if (request !== initialization.current || (account && !account.current()))
      return;
    setOwner(account);
    setWritebackStates({ ...newWritebackStates, ...writebackEdits.current });

    if (Platform.OS === 'ios') {
      // Refresh on focus: a server updated while the app was open must clear
      // the "Update your server" row without an app restart.
      try {
        setMedicationSyncUnsupported(
          !(await serverSupportsMedicationSync(true))
        );
        setMedicationSyncHint(null);
      } catch (error) {
        if (error instanceof InsecureServerUrlError) {
          setMedicationSyncUnsupported(true);
          setMedicationSyncHint(
            t('auth.errors.httpsRequiredEdit', {
              defaultValue:
                'HTTPS is required for server connections. Please edit this configuration to use HTTPS.',
            })
          );
        } else {
          addLog(
            `[SyncScreen] Medication sync capability check failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
            'ERROR'
          );
        }
      }
    }

    if (
      initialized &&
      readsLoaded &&
      (!account || account.current()) &&
      request === initialization.current &&
      reads === readEdits.current &&
      !writing.current &&
      Object.keys(writebackEdits.current).length === 0
    ) {
      await refreshEnabledMetricPermissions(
        newHealthMetricStates,
        account ? newWritebackStates : null
      );
    }

    const bgSyncEnabled = await loadBackgroundSyncEnabled();
    setIsBackgroundSyncEnabled(bgSyncEnabled);

    const syncOnOpen = await loadSyncOnOpenEnabled();
    setIsSyncOnOpenEnabled(syncOnOpen);

    const loadedSyncTime = await loadLastSyncedTime();
    setLastSyncedTime(loadedSyncTime);
    setLastSyncedTimeLoaded(true);
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void initialize();
      const unsubscribe = subscribeAccountChanged(() => {
        rangeOwner.current = null;
        dateRangeSheetRef.current?.dismiss();
        setOwner(undefined);
        setWritebackStates({});
        void initialize();
      });
      return () => {
        initialization.current++;
        unsubscribe();
      };
    }, [initialize])
  );

  // Fetch health data display values after init, on range change, or after permission changes
  useEffect(() => {
    if (!isHealthConnectInitialized) return;
    let cancelled = false;
    // Async data-load effect: flip the loading flag synchronously to show the
    // spinner before the fetch resolves and clears it below.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsLoadingHealthData(true);
    fetchHealthDisplayData(selectedTimeRange, energyUnit).then((data) => {
      if (!cancelled) {
        setHealthData(data);
        setIsLoadingHealthData(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    isHealthConnectInitialized,
    selectedTimeRange,
    healthDataRefreshKey,
    appLocale,
    energyUnit,
  ]);

  const handleToggleBackgroundSync = async (
    newValue: boolean
  ): Promise<void> => {
    if (newValue && Platform.OS === 'android') {
      try {
        const granted = await requestHealthPermissions([
          { accessType: 'read', recordType: 'BackgroundAccessPermission' },
        ]);
        if (!granted) {
          Alert.alert(
            t('syncScreen.permissionRequired.title', {
              defaultValue: 'Permission Required',
            }),
            t('syncScreen.permissionRequired.backgroundAccess', {
              defaultValue:
                'Background access permission is required for background sync. Please grant the permission in Health Connect settings.',
            })
          );
          return;
        }
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        Alert.alert(
          t('syncScreen.permissionError.title', {
            defaultValue: 'Permission Error',
          }),
          t('syncScreen.permissionError.backgroundAccess', {
            defaultValue:
              'Failed to request background access permission: {{error}}',
            error: errorMessage,
          })
        );
        addLog(
          `[SyncScreen] Background access permission error: ${errorMessage}`,
          'ERROR'
        );
        return;
      }
    }
    setIsBackgroundSyncEnabled(newValue);
    await saveBackgroundSyncEnabled(newValue);
    if (newValue) {
      await configureBackgroundSync();
      if (Platform.OS === 'ios') {
        startObservers(() => {
          if (
            AppState.currentState === 'active' &&
            isForegroundAutoSyncWindowOpen()
          ) {
            return;
          }

          const release = tryClaimAutoSync();
          if (!release) return;

          performBackgroundSync('healthkit-observer')
            .catch((error) => {
              addLog(
                `[SyncScreen] Observer-triggered sync failed: ${getErrorMessage(error)}`,
                'ERROR'
              );
            })
            .finally(() => {
              release();
            });
        });
      }
    } else {
      await stopBackgroundSync();
      if (Platform.OS === 'ios') {
        stopObservers();
      }
    }
  };

  const handleToggleSyncOnOpen = async (newValue: boolean): Promise<void> => {
    setIsSyncOnOpenEnabled(newValue);
    await saveSyncOnOpenEnabled(newValue);
  };

  const handleToggleHealthMetric = async (
    metric: HealthMetric,
    newValue: boolean
  ): Promise<void> => {
    if (!readsReady) return;
    readEdits.current++;
    setHealthMetricStates((prevStates) => ({
      ...prevStates,
      [metric.stateKey]: newValue,
    }));
    await saveHealthPreference(metric.preferenceKey, newValue);
    if (!newValue) {
      disableBackgroundDeliveryForMetric(metric.recordType).catch(() => {});
    }
    if (newValue) {
      try {
        // This is a device read. The native adapters preserve existing write
        // grants. Using a captured profile here can turn an account switch
        // during the preference save into a spurious permission denial.
        const grantedPermissions = await requestGrantedHealthPermissions(
          [
            ...(await loadAllEnabledPermissions(null)),
            ...healthMetricPermissions(metric),
          ],
          {
            requireMedicationGrant: metric.id === 'medications',
          }
        );
        const granted =
          missingRequiredHealthMetricPermissions(metric, grantedPermissions)
            .length === 0;
        if (!granted) {
          Alert.alert(
            t('syncScreen.permissionDenied.title', {
              defaultValue: 'Permission Denied',
            }),
            t('syncScreen.permissionDenied.read', {
              defaultValue:
                'Please grant {{metric}} permission in {{settings}}.',
              metric: getHealthMetricLabel(t, metric),
              settings: healthSettingsName,
            })
          );
          setHealthMetricStates((prevStates) => ({
            ...prevStates,
            [metric.stateKey]: false,
          }));
          await saveHealthPreference(metric.preferenceKey, false);
          addLog(
            `Permission Denied: ${metric.defaultLabel} permission not granted.`,
            'WARNING'
          );
        } else {
          addLog(`${metric.id} sync enabled and permissions granted.`, 'INFO');
          enableBackgroundDeliveryForMetric(metric.recordType).catch(() => {});
        }
      } catch (permissionError) {
        const errorMessage =
          permissionError instanceof Error
            ? permissionError.message
            : String(permissionError);
        Alert.alert(
          t('syncScreen.permissionError.title', {
            defaultValue: 'Permission Error',
          }),
          t('syncScreen.permissionError.metricRead', {
            defaultValue: 'Failed to request {{metric}} permissions: {{error}}',
            metric: getHealthMetricLabel(t, metric),
            error: errorMessage,
          })
        );
        setHealthMetricStates((prevStates) => ({
          ...prevStates,
          [metric.stateKey]: false,
        }));
        await saveHealthPreference(metric.preferenceKey, false);
        addLog(
          `Permission Request Error for ${metric.id}: ${errorMessage}`,
          'ERROR'
        );
      }
    }
    refreshSubscriptions();
    setHealthDataRefreshKey((k) => k + 1);
  };

  const handleToggleWriteback = async (
    metric: WritebackMetric,
    newValue: boolean
  ): Promise<void> => {
    if (!owner?.current()) return;
    const persist = async (value: boolean) => {
      try {
        if (value && metric.category === 'Body Measurements') {
          await resetEmptyBodyDays(owner, HEALTH_PREFERENCE_PREFIX, metric.id);
          if (!owner.current()) return false;
        }
        await saveHealthPreference(owner.key(metric.preferenceKey), value);
        return owner.current();
      } catch {
        if (owner.current()) {
          Toast.show({
            type: 'error',
            text1: t('syncScreen.writebackSaveError', {
              defaultValue:
                'Could not save the writeback setting. Please try again.',
            }),
          });
          void initialize();
        }
        return false;
      }
    };
    if (!newValue) {
      const request = initialization.current;
      publishWriteback({ [metric.id]: false });
      // A focus reload can also start while the opt-out is being saved.
      if ((await persist(false)) && request !== initialization.current)
        publishWriteback({ [metric.id]: false });
      return;
    }
    // Do not publish an opt-in to background sync until the native
    // permission decision and the account check have both succeeded.
    // Request the write permission plus everything else already enabled
    // (both directions, every metric), so this toggle can never look like it revoked
    // something else.
    try {
      // Only what this metric needs decides the toggle: an optional extra the
      // person declined (e.g. distance for exercise) leaves it on.
      const existing = await loadAllEnabledPermissions(owner);
      if (!owner.current()) return;
      const grantedPermissions = await requestGrantedHealthPermissions([
        ...existing,
        ...(writebackMetricPermissions(metric) as PermissionRequest[]),
      ]);
      const granted =
        missingRequiredWritebackPermissions(metric, grantedPermissions)
          .length === 0;
      if (!owner.current()) return;
      if (!granted) {
        Alert.alert(
          t('syncScreen.permissionDenied.title', {
            defaultValue: 'Permission Denied',
          }),
          t('syncScreen.permissionDenied.writeRequired', {
            defaultValue:
              'Please grant the permissions {{metric}} needs in {{settings}}.',
            metric: getHealthMetricLabel(t, metric),
            settings: healthSettingsName,
          })
        );

        addLog(`Writeback permission denied: ${metric.id}.`, 'WARNING');
      } else if (await persist(true)) {
        publishWriteback({ [metric.id]: true });
        if (
          Platform.OS === 'android' &&
          metric.extraPermissions?.some(
            (p) =>
              p.optional &&
              p.accessType === 'read' &&
              p.recordType === metric.recordType
          ) &&
          !grantedPermissions.some(
            (p) => p.accessType === 'read' && p.recordType === metric.recordType
          )
        ) {
          Alert.alert(
            t('healthSync.writeOnlyTitle', {
              defaultValue: 'Duplicate entries are possible',
            }),
            t('healthSync.writeOnlyMessage', {
              defaultValue:
                'SparkyFitness can write {{metric}} to Health Connect. Allow read access too so it can check for entries from other apps.',
              metric: getHealthMetricLabel(t, metric),
            })
          );
        }
        addLog(
          `${metric.id} writeback enabled and write permission granted.`,
          'INFO'
        );
      }
    } catch (permissionError) {
      if (!owner.current()) return;
      const errorMessage =
        permissionError instanceof Error
          ? permissionError.message
          : String(permissionError);
      Alert.alert(
        t('syncScreen.permissionError.title', {
          defaultValue: 'Permission Error',
        }),
        t('syncScreen.permissionError.metricWrite', {
          defaultValue:
            'Failed to request {{metric}} write permission: {{error}}',
          metric: getHealthMetricLabel(t, metric),
          error: errorMessage,
        })
      );
      addLog(
        `Writeback permission request error for ${metric.id}: ${errorMessage}`,
        'ERROR'
      );
    }
  };

  const writebackStoreName = isAndroid
    ? t('healthSync.healthConnect', { defaultValue: 'Health Connect' })
    : t('healthSync.appleHealth', { defaultValue: 'Apple Health' });

  // Delete written data, then surface the outcome honestly: success, a warning when
  // some records couldn't be deleted (partial), or an error if it threw. A full purge
  // (range === null) can fail before disabling any switches. Reload after either outcome.
  const doRemoveWritebackData = (
    range: WritebackDateRange | null,
    expected = owner
  ): Promise<void> => {
    return runWritebackAction(async () => {
      if (!expected?.current()) return;
      try {
        const { ok } = await removeWrittenData(range, expected);
        if (!expected.current()) return;
        if (ok) {
          Toast.show({
            type: 'success',
            text1: t('syncScreen.removal.removed', { defaultValue: 'Removed' }),
            text2: t('syncScreen.removal.deleted', {
              defaultValue:
                'Removed tracked records for this account from {{store}}.',
              store: writebackStoreName,
            }),
          });
        } else {
          Toast.show({
            type: 'error',
            text1: t('syncScreen.removal.partial', {
              defaultValue: 'Partially removed',
            }),
            text2: t('syncScreen.removal.partialMessage', {
              defaultValue: "Some records couldn't be deleted from {{store}}.",
              store: writebackStoreName,
            }),
          });
        }
      } catch (error) {
        if (!expected?.current()) return;
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        addLog(
          `[SyncScreen] Failed to remove writeback data: ${errorMessage}`,
          'ERROR'
        );
        Toast.show({
          type: 'error',
          text1: t('common.error', { defaultValue: 'Error' }),
          text2: t('syncScreen.removal.errorMessage', {
            defaultValue: 'Could not remove data from {{store}}.',
            store: writebackStoreName,
          }),
        });
      } finally {
        if (range === null && expected.current()) {
          try {
            const states = await readWritebackStates(expected);
            if (expected.current()) publishWriteback(states);
          } catch {
            if (expected.current()) setOwner(null);
          }
        }
      }
    });
  };

  // Full purge → confirm (it's destructive and turns writeback off).
  const handleRemoveAllData = (): void => {
    Alert.alert(
      t('syncScreen.removal.confirmTitle', {
        defaultValue: 'Remove records from {{store}}',
        store: writebackStoreName,
      }),
      t('syncScreen.removal.confirmMessageAll', {
        defaultValue:
          'Turn off writeback and remove the {{store}} records tracked for this account on this device? Older records without account information will stay.',
        store: writebackStoreName,
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () => doRemoveWritebackData(null),
        },
      ],
      { cancelable: true }
    );
  };

  // Date range → the picker's own confirm button is the commit point.
  const handleRemoveDateRange = (): void => {
    if (!owner?.current()) return;
    rangeOwner.current = owner;
    dateRangeSheetRef.current?.present();
  };

  const handleToggleAllMetrics = async (): Promise<void> => {
    if (!readsReady) return;
    const newValue = !isAllMetricsEnabled;

    const newHealthMetricStates: HealthMetricStates = {};
    HEALTH_METRICS.forEach((metric) => {
      newHealthMetricStates[metric.stateKey] = unavailableMetricIds.has(
        metric.id
      )
        ? false
        : newValue;
    });

    if (newValue) {
      addLog(
        `[SyncScreen] Requesting permissions for all ${HEALTH_METRICS.length} metrics`,
        'DEBUG'
      );

      try {
        const grantedPermissions = await requestGrantedHealthPermissions([
          ...(await loadAllEnabledPermissions(owner ?? null)).filter(
            (permission) => permission.accessType === 'write'
          ),
          ...HEALTH_METRICS.flatMap((metric) =>
            healthMetricPermissions(metric)
          ),
        ]);
        const covered = metricsCoveredByGrant(
          HEALTH_METRICS,
          grantedPermissions
        );
        const allWritebackRequiredGranted = WRITEBACK_METRICS.filter(
          (metric) => writebackStates[metric.id] === true
        ).every(
          (metric) =>
            missingRequiredWritebackPermissions(metric, grantedPermissions)
              .length === 0
        );
        const granted =
          covered.size === HEALTH_METRICS.length && allWritebackRequiredGranted;

        if (!granted) {
          // Keep each metric whose own required permissions were granted: one
          // that was declined, or that this Health Connect can't grant, must
          // not switch every other metric off.
          const onlyWritebackDeclined = covered.size === HEALTH_METRICS.length;
          Alert.alert(
            t('syncScreen.permissionRequired.allTitle', {
              defaultValue: 'Permissions Required',
            }),
            onlyWritebackDeclined
              ? t('syncScreen.permissionRequired.writebackMessage', {
                  defaultValue:
                    'Every metric will sync. To write your data back, grant the missing permissions in {{settings}}.',
                  settings: healthSettingsName,
                })
              : t('syncScreen.permissionRequired.allMessage', {
                  defaultValue:
                    'Some permissions were not granted. Please enable all required health permissions in the {{settings}} to sync all data.',
                  settings: healthSettingsName,
                })
          );
          HEALTH_METRICS.forEach((metric) => {
            newHealthMetricStates[metric.stateKey] = covered.has(
              metric.stateKey
            );
          });
          addLog(
            `[SyncScreen] Not all permissions were granted. Enabled the ${covered.size}/${HEALTH_METRICS.length} metrics that were.`,
            'WARNING'
          );
        } else {
          addLog(
            `[SyncScreen] All ${HEALTH_METRICS.length} metric permissions granted`,
            'INFO'
          );
        }
      } catch (permissionError) {
        const errorMessage =
          permissionError instanceof Error
            ? permissionError.message
            : String(permissionError);
        Alert.alert(
          t('syncScreen.permissionError.title', {
            defaultValue: 'Permission Error',
          }),
          t('syncScreen.permissionError.allMetrics', {
            defaultValue:
              'An error occurred while requesting health permissions: {{error}}',
            error: errorMessage,
          })
        );
        addLog(
          `[SyncScreen] Error requesting all permissions: ${errorMessage}`,
          'ERROR'
        );
        // No permission decision was made. Keep the previous switches.
        return;
      }
    } else {
      addLog(
        `[SyncScreen] Disabling all ${HEALTH_METRICS.length} metrics`,
        'DEBUG'
      );
      disableAllBackgroundDelivery().catch(() => {});
      cleanupAllSubscriptions();
    }

    readEdits.current++;
    setHealthMetricStates(newHealthMetricStates);

    const saveErrors: string[] = [];
    for (const metric of HEALTH_METRICS) {
      try {
        await saveHealthPreference(
          metric.preferenceKey,
          newHealthMetricStates[metric.stateKey]
        );
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        saveErrors.push(`${metric.id}: ${errorMessage}`);
      }
    }

    if (saveErrors.length > 0) {
      addLog(
        `[SyncScreen] Failed to save ${saveErrors.length}/${HEALTH_METRICS.length} metric preferences`,
        'WARNING',
        saveErrors
      );
    }

    if (newValue) {
      setupBackgroundDeliveryForEnabledMetrics().catch(() => {});
    }

    refreshSubscriptions();
    setHealthDataRefreshKey((k) => k + 1);
  };

  const handleShareHealthReport = async (): Promise<void> => {
    setIsSharingReport(true);
    try {
      await shareHealthDiagnosticReport();
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      Alert.alert(
        t('common.error', { defaultValue: 'Error' }),
        t('syncScreen.report.error', {
          defaultValue: 'Failed to generate health data report: {{error}}',
          error: errorMessage,
        })
      );
    }
    setIsSharingReport(false);
  };

  const runSync = useCallback(
    (forceTelemetry: boolean): void => {
      syncMutation.mutate({
        timeRange: selectedTimeRange,
        healthMetricStates,
        forceTelemetry,
      });
    },
    [syncMutation, selectedTimeRange, healthMetricStates]
  );

  /**
   * Manual sync. Offers to re-send workout details as well as new data.
   *
   * Workout routes and sample series are collected once per workout and then
   * skipped on every later run, so a plain sync cannot bring them back — and
   * because that record lives on the device, deleting the data server-side
   * does not clear it either. Asking here is what makes the expensive option
   * reachable at all, and keeps it a deliberate choice rather than a button
   * that is quietly slow every time.
   *
   * With nothing collected yet the two options do identical work, so the
   * prompt is skipped rather than asking a question with one real answer.
   */
  // Concrete dates rather than "Last 30 Days": the window is what the choice
  // applies to, so showing it removes a step of interpretation. Formatted
  // through the app locale, like every other date in the app.
  const syncRangeTitle = useMemo(() => {
    const toDay = (d: Date): string =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
    const start = formatShortDate(
      toDay(getSyncStartDate(selectedTimeRange)),
      dateLocale
    );
    const end = formatShortDate(toDay(new Date()), dateLocale);
    return start === end
      ? t('syncScreen.syncChoice.titleSingleDay', {
          defaultValue: 'Sync {{day}}',
          day: end,
        })
      : t('syncScreen.syncChoice.title', {
          defaultValue: 'Sync {{start}} – {{end}}',
          start,
          end,
        });
  }, [selectedTimeRange, dateLocale, t]);

  const syncChoiceItems = useMemo<ActionSheetItem[]>(
    () => [
      {
        key: 'quick',
        label: t('syncScreen.syncChoice.quick', { defaultValue: 'Quick Sync' }),
        description: t('syncScreen.syncChoice.quickDescription', {
          defaultValue:
            'Sends all your health data. Workouts already synced keep the map and heart rate they have.',
        }),
        onPress: () => runSync(false),
      },
      {
        key: 'all',
        label: t('syncScreen.syncChoice.all', { defaultValue: 'All Sync' }),
        description: t('syncScreen.syncChoice.allDescription', {
          defaultValue:
            'The same, and also re-reads the map and heart rate for workouts already synced. Slower.',
        }),
        onPress: () => runSync(true),
      },
    ],
    [t, runSync]
  );

  const handleSync = useCallback((): void => {
    if (syncMutation.isPending || isSyncClaimed()) return;
    void (async () => {
      let canForce = false;
      try {
        canForce = await hasAnyEnrichedSessions();
      } catch {
        // Unreadable cache: fall through to a normal sync rather than
        // blocking the button on a diagnostic question.
      }
      if (!canForce) {
        runSync(false);
        return;
      }
      syncChoiceSheetRef.current?.present();
    })();
  }, [syncMutation.isPending, runSync]);

  const header = useScreenHeader({
    title: t('syncScreen.title', { defaultValue: 'Health Data Sync' }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingTop: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
      >
        {owner && <HealthSyncUpgradeNotice />}
        {/* Sync Range */}
        <View className="bg-surface rounded-xl p-4 py-3 mb-4 shadow-sm">
          <View className="flex-row items-center justify-between">
            <Text className="text-base font-semibold text-text-primary">
              {t('syncScreen.range.title', { defaultValue: 'Sync Range' })}
            </Text>
            <BottomSheetPicker
              value={selectedTimeRange}
              options={timeRangeOptions}
              onSelect={async (value) => {
                rangeEdits.current++;
                setSelectedTimeRange(value);
                await saveTimeRange(value);
              }}
              title={t('syncScreen.range.selectTitle', {
                defaultValue: 'Select Sync Range',
              })}
              containerStyle={{ flex: 1, maxWidth: 180, marginLeft: 16 }}
            />
          </View>
          <Text className="text-text-secondary text-xs mt-1">
            {t('syncScreen.range.description', {
              defaultValue:
                'Controls how much data will be included in the next sync',
            })}
          </Text>
          {(selectedTimeRange === '180d' || selectedTimeRange === '365d') && (
            <Text className="text-text-secondary text-xs mt-2">
              {t('syncScreen.range.largeWarning', {
                defaultValue: 'Large time ranges may take a while.',
              })}
            </Text>
          )}
        </View>
        {/* Sync Now Button */}
        <Button
          variant="primary"
          className="flex-row items-center mb-2"
          onPress={handleSync}
          disabled={
            !readsReady ||
            syncMutation.isPending ||
            isSyncClaimed() ||
            !isHealthConnectInitialized
          }
        >
          <Image
            source={require('../../assets/icons/sync_now_alt.png')}
            className="w-6 h-6 mr-3"
            tintColor="#fff"
          />
          <View className="flex-1">
            <Text className="text-white text-lg font-semibold">
              {syncMutation.isPending
                ? t('syncScreen.syncing', { defaultValue: 'Syncing…' })
                : t('syncScreen.syncNow', { defaultValue: 'Sync Now' })}
            </Text>
            <Text className="text-white/80 text-sm mt-0.5">
              {t('syncScreen.sendToServer', {
                defaultValue: 'Send your health data to your server',
              })}
            </Text>
          </View>
        </Button>

        {!isHealthConnectInitialized && (
          <Text className="text-red-500 mt-2.5 text-center">
            {isAndroid
              ? t('syncScreen.unavailable.healthConnect', {
                  defaultValue:
                    'Health Connect is not available. Please make sure it is installed and enabled.',
                })
              : t('syncScreen.unavailable.healthKit', {
                  defaultValue:
                    'Health data (HealthKit) is not available. Please enable Health access in the iOS Health app.',
                })}
          </Text>
        )}

        {/* Last Synced Time - always reserve space to prevent layout shift */}
        <View>
          <Text className="text-text-muted text-center mb-2">
            {lastSyncedTimeLoaded ? (
              lastSyncedTime ? (
                <>
                  <Text className="font-bold">
                    {t('syncScreen.lastSynced', {
                      defaultValue: 'Last synced:',
                    })}
                  </Text>{' '}
                  {formatRelativeTime(
                    new Date(lastSyncedTime),
                    t,
                    dateLocale,
                    preferences?.time_format
                  )}
                </>
              ) : (
                formatRelativeTime(
                  null,
                  t,
                  dateLocale,
                  preferences?.time_format
                )
              )
            ) : (
              ' '
            )}
          </Text>
          <HealthSourceLabel className="text-center mb-2" />
        </View>

        {/* Import Full History */}
        <SettingsRow
          icon="history"
          title={t('syncScreen.import.title', {
            defaultValue: 'Import Full History',
          })}
          subtitle={t('syncScreen.import.subtitle', {
            defaultValue: 'One-time import of all past health data',
          })}
          onPress={() => navigation.navigate('ImportHistory')}
          disabled={!isHealthConnectInitialized}
          iconColor={accentPrimary}
        />

        {/* Health Disclaimer */}
        {Platform.OS === 'android' && (
          <Text className="text-text-secondary text-sm text-center mb-4 mt-2">
            <>
              <Text className="font-semibold">
                {t('healthSync.notMedicalAdvice', {
                  defaultValue: 'Not medical advice.',
                })}
              </Text>{' '}
              {t('healthSync.consultProfessional', {
                defaultValue:
                  'Consult a healthcare professional for medical advice, diagnosis, or treatment.',
              })}
            </>
          </Text>
        )}
        <SyncFrequency
          isEnabled={isBackgroundSyncEnabled}
          onToggle={handleToggleBackgroundSync}
        />
        <SyncOnOpen
          isEnabled={isSyncOnOpenEnabled}
          onToggle={handleToggleSyncOnOpen}
        />

        <HealthDataSync
          disabled={!readsReady}
          healthMetricStates={healthMetricStates}
          handleToggleHealthMetric={handleToggleHealthMetric}
          isAllMetricsEnabled={isAllMetricsEnabled}
          handleToggleAllMetrics={handleToggleAllMetrics}
          healthData={healthData}
          isLoadingHealthData={isLoadingHealthData}
          unavailableMetricIds={unavailableMetricIds}
          unavailableMetricHint={medicationSyncHint ?? undefined}
        />

        {owner ? (
          <HealthDataWriteback
            writebackStates={writebackStates}
            disabled={writebackBusy}
            handleToggleWriteback={(metric, value) =>
              runWritebackAction(() => handleToggleWriteback(metric, value))
            }
            onRemoveAllData={handleRemoveAllData}
            onRemoveDateRange={handleRemoveDateRange}
          />
        ) : owner === null ? (
          <Button variant="ghost" onPress={() => void initialize()}>
            <Text className="text-text-primary">
              {t('syncScreen.retryWritebackAccount', {
                defaultValue:
                  'Unable to verify the account for writeback. Tap to retry.',
              })}
            </Text>
          </Button>
        ) : null}
        <DateRangeSheet
          ref={dateRangeSheetRef}
          description={t('syncScreen.removal.rangeNotice', {
            defaultValue:
              'Removing records does not disable synchronization. Records may be exported again during a future sync.',
          })}
          onConfirm={(from, to) => {
            const expected = rangeOwner.current;
            rangeOwner.current = null;
            if (expected) void doRemoveWritebackData({ from, to }, expected);
          }}
        />

        <ActionSheet
          ref={syncChoiceSheetRef}
          title={syncRangeTitle}
          items={syncChoiceItems}
        />

        {/* Health Data Report — Android only */}
        {isAndroid && (
          <View className="mt-4">
            <Button
              variant="ghost"
              className="flex-row items-center"
              onPress={handleShareHealthReport}
              disabled={!isHealthConnectInitialized || isSharingReport}
            >
              {isSharingReport ? (
                <ActivityIndicator size="small" className="mr-3" />
              ) : (
                <Icon name="share" size={20} color={accentPrimary} />
              )}
              <View className="flex-1 ml-3">
                <Text className="text-accent-primary text-base font-semibold">
                  {isSharingReport
                    ? t('syncScreen.report.generating', {
                        defaultValue: 'Generating…',
                      })
                    : t('syncScreen.report.title', {
                        defaultValue: 'Health Data Report',
                      })}
                </Text>
                <Text className="text-text-secondary text-sm mt-0.5">
                  {t('syncScreen.report.subtitle', {
                    defaultValue:
                      'Export anonymized health data for bug reports',
                  })}
                </Text>
              </View>
            </Button>
            <Text className="text-text-muted text-xs px-2 mt-2">
              {t('syncScreen.report.privacy', {
                defaultValue:
                  'Reads the last 4 hours of data from Health Connect for troubleshooting.\nValues are rounded for privacy. Nothing is sent automatically.',
              })}
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
};

export default SyncScreen;
