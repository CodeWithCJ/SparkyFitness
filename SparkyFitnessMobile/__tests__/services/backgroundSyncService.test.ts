import { importDecision } from '../../src/services/shared/importDestination';
jest.mock('../../src/services/shared/importDestination', () => ({
  importDecision: jest.fn(async () => 'allowed'),
}));
import { runWriteback } from '../../src/services/writeback';
jest.mock('../../src/services/writeback', () => ({ runWriteback: jest.fn() }));
import {
  triggerManualSync,
  performBackgroundSync,
  flushPendingHealthSyncCacheRefresh,
} from '../../src/services/backgroundSyncService';
import {
  setBackfillRunning,
  tryClaimAutoSync,
  isSyncInFlight,
} from '../../src/services/autoSyncCoordinator';
import { refreshHealthSyncCache } from '../../src/hooks/refreshHealthSyncCache';
import { TimeoutError } from '../../src/utils/concurrency';
import { AppState, Platform } from 'react-native';
import * as telemetryBudget from '../../src/services/shared/telemetryBudget';
import { fetchDailySummary } from '../../src/services/api/dailySummaryApi';
import { ensureTimezoneBootstrapped } from '../../src/services/api/preferencesApi';
import { CalorieWidgetBridge } from '../../src/services/CalorieWidgetBridge';
import { fetchFeatureChoices } from '../../src/services/api/featureChoicesApi';
import { reconcileOralCareReminders } from '../../src/services/oralCareReminderService';
import {
  hasStoredFastGoalNotification,
  stopFastGoalNotifications,
} from '../../src/hooks/useFasting';
import { noteFastingSeenOffInBackground } from '../../src/hooks/fastingReadGate';
import {
  hasScheduledSymptomNudges,
  stopSymptomNudges,
} from '../../src/services/symptomReminderService';
import * as i18nModule from '../../src/localization/i18n';
import {
  listEntries,
  listMedications,
} from '../../src/services/api/medicationsApi';
import {
  cancelMedicationRemindersOfOtherServers,
  reconcileMedicationReminders,
} from '../../src/services/medicationReminderService';
import { retryPendingMedicationActions } from '../../src/services/medicationNotificationHandler';
import { queryClient } from '../../src/hooks/queryClient';
import {
  accountGeneration,
  bumpAccountGeneration,
} from '../../src/offline/accountGeneration';
import { featureChoicesQueryKey } from '../../src/hooks/queryKeys';
import {
  cancelCoachNotifications,
  coachIdentityReadyVersion,
  notifyNewCoachMessages,
  waitForCoachIdentityReady,
} from '../../src/services/coachNotificationService';
import { currentServerId } from '../../src/services/notificationServerScope';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';

jest.mock('../../src/services/shared/writebackAccount', () =>
  require('../helpers/healthImportAccount')
);

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

jest.mock('../../src/services/api/healthDataApi', () => ({
  syncHealthData: jest.fn(),
}));

jest.mock('../../src/services/api/dailySummaryApi', () => ({
  fetchDailySummary: jest.fn(),
}));

jest.mock('../../src/services/api/preferencesApi', () => ({
  ensureTimezoneBootstrapped: jest.fn(),
  fetchPreferences: jest.fn(() => Promise.resolve({ energy_unit: 'kcal' })),
}));

jest.mock('../../src/services/CalorieWidgetBridge', () => ({
  CalorieWidgetBridge: {
    setCalorieSnapshot: jest.fn(() => Promise.resolve()),
    reloadWidget: jest.fn(() => Promise.resolve()),
    setMacroSnapshot: jest.fn(() => Promise.resolve()),
    reloadMacroWidget: jest.fn(() => Promise.resolve()),
    setWaterSnapshot: jest.fn(() => Promise.resolve()),
    reloadWaterWidget: jest.fn(() => Promise.resolve()),
    isAvailable: true,
  },
}));

jest.mock('../../src/services/api/featureChoicesApi', () => ({
  fetchFeatureChoices: jest.fn(() => Promise.resolve({ feature_choices: {} })),
}));

jest.mock('../../src/services/api/medicationsApi', () => ({
  listMedications: jest.fn(() => Promise.resolve([])),
  listEntries: jest.fn(() => Promise.resolve([])),
}));

jest.mock('../../src/services/medicationReminderService', () => ({
  reconcileMedicationReminders: jest.fn(() => Promise.resolve()),
  cancelMedicationRemindersOfOtherServers: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../src/services/oralCareReminderService', () => ({
  reconcileOralCareReminders: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../src/hooks/useFasting', () => ({
  hasStoredFastGoalNotification: jest.fn(() => Promise.resolve(false)),
  stopFastGoalNotifications: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../src/hooks/fastingReadGate', () => ({
  noteFastingSeenOffInBackground: jest.fn(),
}));

jest.mock('../../src/services/symptomReminderService', () => ({
  hasScheduledSymptomNudges: jest.fn(() => Promise.resolve(false)),
  stopSymptomNudges: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../src/services/coachNotificationService', () => ({
  notifyNewCoachMessages: jest.fn(() => Promise.resolve(0)),
  cancelCoachNotifications: jest.fn(() => Promise.resolve()),
  coachIdentityReadyVersion: jest.fn(() => 0),
  waitForCoachIdentityReady: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../src/services/notificationServerScope', () => ({
  currentServerId: jest.fn(() => Promise.resolve(null)),
}));

jest.mock('../../src/services/medicationNotificationHandler', () => ({
  retryPendingMedicationActions: jest.fn(() => Promise.resolve(false)),
}));

jest.mock('../../src/services/storage', () => ({
  loadLastSyncedTime: jest.fn(),
  saveLastSyncedTime: jest.fn(),
  loadBackgroundSyncEnabled: jest.fn(),
  savePendingHealthSyncCacheRefresh: jest.fn(),
  consumePendingHealthSyncCacheRefresh: jest.fn(),
  getActiveServerConfigId: jest.fn(() => Promise.resolve('test-config-id')),
}));

jest.mock('../../src/HealthMetrics', () => ({
  // Real derivation logic — the readKind triage depends on it.
  metricReadKind: jest.requireActual('../../src/HealthMetrics').metricReadKind,
  HEALTH_METRICS: [
    {
      id: 'steps',
      recordType: 'Steps',
      preferenceKey: 'isStepsSyncEnabled',
      defaultLabel: 'Steps',
      readKind: 'cumulative-day',
    },
    {
      id: 'active-calories',
      recordType: 'ActiveCaloriesBurned',
      preferenceKey: 'isActiveCaloriesSyncEnabled',
      defaultLabel: 'Active Calories',
      readKind: 'cumulative-day',
    },
    {
      id: 'total-calories',
      recordType: 'TotalCaloriesBurned',
      preferenceKey: 'isTotalCaloriesSyncEnabled',
      defaultLabel: 'Total Calories',
      readKind: 'cumulative-day',
    },
    {
      id: 'distance',
      recordType: 'Distance',
      preferenceKey: 'isDistanceSyncEnabled',
      defaultLabel: 'Distance',
      readKind: 'cumulative-day',
    },
    {
      id: 'floors',
      recordType: 'FloorsClimbed',
      preferenceKey: 'isFloorsClimbedSyncEnabled',
      defaultLabel: 'Floors',
      readKind: 'cumulative-day',
    },
    {
      id: 'bmr',
      recordType: 'BasalMetabolicRate',
      preferenceKey: 'isBmrSyncEnabled',
      defaultLabel: 'BMR',
      readKind: 'cumulative-day',
    },
    {
      id: 'heart-rate',
      recordType: 'HeartRate',
      preferenceKey: 'isHeartRateSyncEnabled',
      defaultLabel: 'Heart Rate',
      type: 'heart_rate',
      unit: 'bpm',
      aggregationStrategy: 'min-max-avg',
    },
    {
      id: 'sleep',
      recordType: 'SleepSession',
      preferenceKey: 'isSleepSyncEnabled',
      defaultLabel: 'Sleep',
    },
    {
      id: 'exercise',
      recordType: 'ExerciseSession',
      preferenceKey: 'isExerciseSyncEnabled',
      defaultLabel: 'Exercise',
    },
    {
      id: 'weight',
      recordType: 'Weight',
      preferenceKey: 'isWeightSyncEnabled',
      defaultLabel: 'Weight',
    },
  ],
}));

// The background service consumes the facade only for preferences, locked-device
// counters, and the healthReadProvider object — the REAL sync engine and window
// builders run under this suite. The per-metric jest.fns below are the provider's
// internals, exposed as top-level handles so tests can drive and assert reads the
// same way they always have.
jest.mock('../../src/services/healthConnectService', () => {
  const readHealthRecords = jest.fn();
  const getAggregatedStepsByDate = jest.fn();
  const getAggregatedActiveCaloriesByDate = jest.fn();
  const getAggregatedTotalCaloriesByDate = jest.fn();
  const getAggregatedDistanceByDate = jest.fn();
  const getAggregatedFloorsClimbedByDate = jest.fn();
  const transformHealthRecords = jest.fn((data: unknown[]) => data);
  const aggregateSleepSessions = jest.fn((data: unknown[]) => data);
  const enrichExerciseSessions = jest.fn(async (data: unknown[]) => data);
  // Default null = no verified day-statistics spec → raw sample fallback (Android parity).
  const readMinMaxAvgByDayDetailed = jest.fn().mockResolvedValue(null);

  // Mirrors the real provider: dispatches to the per-metric readers the tests control,
  // and returns null for anything unlisted (capability missing → raw-path fallback,
  // e.g. Android BasalMetabolicRate).
  const cumulativeReaders: Record<string, jest.Mock> = {
    Steps: getAggregatedStepsByDate,
    ActiveCaloriesBurned: getAggregatedActiveCaloriesByDate,
    TotalCaloriesBurned: getAggregatedTotalCaloriesByDate,
    Distance: getAggregatedDistanceByDate,
    FloorsClimbed: getAggregatedFloorsClimbedByDate,
  };
  const readCumulativeByDay = jest.fn(
    async (metric: { recordType: string }, startDate: Date, endDate: Date) => {
      const reader = cumulativeReaders[metric.recordType];
      if (!reader) return null;
      const records = await reader(startDate, endDate);
      return { records: records ?? [] };
    }
  );

  const healthReadProvider = {
    readCumulativeByDay,
    readMinMaxAvgByDay: readMinMaxAvgByDayDetailed,
    readRaw: jest.fn(
      async (recordType: string, startDate: Date, endDate: Date) => {
        const records = await readHealthRecords(recordType, startDate, endDate);
        return { records: records ?? [] };
      }
    ),
    postProcessRaw: jest.fn(
      async (metric: { recordType: string }, records: unknown[]) => {
        if (metric.recordType === 'SleepSession')
          return aggregateSleepSessions(records);
        if (metric.recordType === 'ExerciseSession')
          return enrichExerciseSessions(records);
        return records;
      }
    ),
    transform: transformHealthRecords,
  };

  return {
    initHealthConnect: jest.fn().mockResolvedValue(true),
    loadHealthPreference: jest.fn(),
    resetDatabaseInaccessibleCount: jest.fn(),
    getDatabaseInaccessibleCount: jest.fn().mockReturnValue(0),
    getClientUnavailableCount: jest.fn().mockReturnValue(0),
    healthReadProvider,
    // Direct handles for the tests.
    readCumulativeByDay,
    readMinMaxAvgByDayDetailed,
    readHealthRecords,
    transformHealthRecords,
    aggregateSleepSessions,
    enrichExerciseSessions,
    getAggregatedStepsByDate,
    getAggregatedActiveCaloriesByDate,
    getAggregatedTotalCaloriesByDate,
    getAggregatedDistanceByDate,
    getAggregatedFloorsClimbedByDate,
  };
});

// The engine's aggregateByDay tail stays a controllable boundary in this suite
// (its behavior is pinned by __tests__/services/shared/dataAggregation.test.ts).
jest.mock('../../src/services/shared/dataAggregation', () => ({
  aggregateByDay: jest.fn((data: unknown[]) => data),
}));

jest.mock('../../src/hooks/refreshHealthSyncCache', () => ({
  refreshHealthSyncCache: jest.fn(),
}));

const api = require('../../src/services/api/healthDataApi') as {
  syncHealthData: jest.Mock;
};
const storage = require('../../src/services/storage') as {
  loadLastSyncedTime: jest.Mock;
  saveLastSyncedTime: jest.Mock;
  loadBackgroundSyncEnabled: jest.Mock;
  savePendingHealthSyncCacheRefresh: jest.Mock;
  consumePendingHealthSyncCacheRefresh: jest.Mock;
};
const healthService = {
  ...(require('../../src/services/healthConnectService') as {
    initHealthConnect: jest.Mock;
    loadHealthPreference: jest.Mock;
    readHealthRecords: jest.Mock;
    readMinMaxAvgByDayDetailed: jest.Mock;
    readCumulativeByDay: jest.Mock;
    transformHealthRecords: jest.Mock;
    aggregateSleepSessions: jest.Mock;
    enrichExerciseSessions: jest.Mock;
    getAggregatedStepsByDate: jest.Mock;
    getAggregatedActiveCaloriesByDate: jest.Mock;
    getAggregatedTotalCaloriesByDate: jest.Mock;
    getAggregatedDistanceByDate: jest.Mock;
    getAggregatedFloorsClimbedByDate: jest.Mock;
    resetDatabaseInaccessibleCount: jest.Mock;
    getDatabaseInaccessibleCount: jest.Mock;
    getClientUnavailableCount: jest.Mock;
  }),
  aggregateByDay: (
    require('../../src/services/shared/dataAggregation') as {
      aggregateByDay: jest.Mock;
    }
  ).aggregateByDay,
};
const mockRefreshHealthSyncCache =
  refreshHealthSyncCache as jest.MockedFunction<typeof refreshHealthSyncCache>;
const mockFetchDailySummary = fetchDailySummary as jest.MockedFunction<
  typeof fetchDailySummary
>;
const mockEnsureTimezoneBootstrapped =
  ensureTimezoneBootstrapped as jest.MockedFunction<
    typeof ensureTimezoneBootstrapped
  >;
const mockSetCalorieSnapshot =
  CalorieWidgetBridge.setCalorieSnapshot as jest.MockedFunction<
    typeof CalorieWidgetBridge.setCalorieSnapshot
  >;
const mockReloadCalorieWidget =
  CalorieWidgetBridge.reloadWidget as jest.MockedFunction<
    typeof CalorieWidgetBridge.reloadWidget
  >;
const mockSetMacroSnapshot =
  CalorieWidgetBridge.setMacroSnapshot as jest.MockedFunction<
    typeof CalorieWidgetBridge.setMacroSnapshot
  >;
const mockReloadMacroWidget =
  CalorieWidgetBridge.reloadMacroWidget as jest.MockedFunction<
    typeof CalorieWidgetBridge.reloadMacroWidget
  >;
const mockSetWaterSnapshot =
  CalorieWidgetBridge.setWaterSnapshot as jest.MockedFunction<
    typeof CalorieWidgetBridge.setWaterSnapshot
  >;
const mockReloadWaterWidget =
  CalorieWidgetBridge.reloadWaterWidget as jest.MockedFunction<
    typeof CalorieWidgetBridge.reloadWaterWidget
  >;
const widgetSummaryResponse: Awaited<ReturnType<typeof fetchDailySummary>> = {
  goals: {
    calories: 2100,
    protein: 160,
    carbs: 220,
    fat: 70,
    dietary_fiber: 30,
    water_goal_ml: 3000,
  },
  foodEntries: [
    {
      id: 'remote-entry',
      meal_type: 'snacks',
      quantity: 1,
      unit: 'serving',
      entry_date: '2024-01-15',
      serving_size: 1,
      calories: 350,
      protein: 20,
      carbs: 40,
      fat: 12,
    },
  ],
  exerciseSessions: [],
  waterIntake: 1250,
  waterIntakeBreakdown: {
    water_ml: 1250,
    manual_ml: 1000,
    ledger_ml: 1000,
    food_ml: 250,
  },
  stepCalories: 0,
  calorieBalance: {
    eaten: 350,
    burned: 100,
    remaining: 1850,
    goal: 2100,
    net: 250,
    progress: 17,
    bmr: 1700,
    exerciseSource: 'steps',
    tdeeProjection: null,
  },
  adjustedGoals: null,
};

describe('performBackgroundSync (via triggerManualSync)', () => {
  const setAppState = (state: string) => {
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      value: state,
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2024-01-15T14:30:00Z'));
    jest.spyOn(console, 'log').mockImplementation();
    // clearAllMocks keeps implementations set inside earlier tests; pin the
    // identity default so per-test mockReturnValue overrides cannot leak forward
    // (the real aggregateByDay returns [] for empty input, matching identity here).
    healthService.aggregateByDay.mockImplementation((data: unknown[]) => data);
    healthService.initHealthConnect.mockResolvedValue(true);
    api.syncHealthData.mockResolvedValue(undefined);
    storage.savePendingHealthSyncCacheRefresh.mockResolvedValue(undefined);
    storage.consumePendingHealthSyncCacheRefresh.mockResolvedValue(false);
    mockFetchDailySummary.mockReset();
    mockEnsureTimezoneBootstrapped.mockReset().mockResolvedValue('UTC');
    mockSetCalorieSnapshot.mockReset().mockResolvedValue(undefined);
    mockReloadCalorieWidget.mockReset().mockResolvedValue(undefined);
    mockSetMacroSnapshot.mockReset().mockResolvedValue(undefined);
    mockReloadMacroWidget.mockReset().mockResolvedValue(undefined);
    mockSetWaterSnapshot.mockReset().mockResolvedValue(undefined);
    mockReloadWaterWidget.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'ios',
    });
    setAppState('active');
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('Android widget refresh (#2291)', () => {
    test('uses the account timezone to select the current server day', async () => {
      Object.defineProperty(Platform, 'OS', {
        configurable: true,
        value: 'android',
      });
      healthService.loadHealthPreference.mockResolvedValue(false);
      mockEnsureTimezoneBootstrapped.mockResolvedValue('Pacific/Kiritimati');
      mockFetchDailySummary.mockResolvedValue(widgetSummaryResponse);

      await triggerManualSync();

      expect(mockEnsureTimezoneBootstrapped).toHaveBeenCalledWith({
        throwOnFailure: true,
      });
      expect(mockFetchDailySummary).toHaveBeenCalledWith('2024-01-16');
      expect(JSON.parse(mockSetCalorieSnapshot.mock.calls[0][0])).toMatchObject(
        {
          date: '2024-01-16',
        }
      );
      expect(JSON.parse(mockSetMacroSnapshot.mock.calls[0][0])).toMatchObject({
        date: '2024-01-16',
      });
    });

    test('pulls the current server summary after a no-data background run without opening the app', async () => {
      Object.defineProperty(Platform, 'OS', {
        configurable: true,
        value: 'android',
      });
      healthService.loadHealthPreference.mockResolvedValue(false);
      mockFetchDailySummary.mockResolvedValue(widgetSummaryResponse);

      await triggerManualSync();

      expect(mockFetchDailySummary).toHaveBeenCalledWith('2024-01-15');
      const caloriePayload = JSON.parse(
        mockSetCalorieSnapshot.mock.calls[0][0]
      ) as Record<string, number | string>;
      expect(caloriePayload).toMatchObject({
        date: '2024-01-15',
        food: 350,
        burned: 100,
        remaining: 1850,
        goal: 2100,
        progress: 0.16,
      });
      expect(mockReloadCalorieWidget).toHaveBeenCalledTimes(1);

      const macroPayload = JSON.parse(
        mockSetMacroSnapshot.mock.calls[0][0]
      ) as Record<string, number | string>;
      expect(macroPayload).toMatchObject({
        date: '2024-01-15',
        protein: 20,
        carbs: 40,
        fat: 12,
        calories: 350,
        remaining: 1850,
        proteinGoal: 160,
        carbsGoal: 220,
        fatGoal: 70,
      });
      expect(mockReloadMacroWidget).toHaveBeenCalledTimes(1);

      // Only the totals: the drink and the unit are the dashboard's to send,
      // and the native side keeps the ones it last got.
      const waterPayload = JSON.parse(
        mockSetWaterSnapshot.mock.calls[0][0]
      ) as Record<string, number | string>;
      expect(waterPayload).toMatchObject({
        date: '2024-01-15',
        consumedMl: 1250,
        goalMl: 3000,
        manualMl: 1000,
      });
      expect(waterPayload).not.toHaveProperty('drinkMl');
      expect(waterPayload).not.toHaveProperty('unit');
      expect(waterPayload).not.toHaveProperty('canLog');
      expect(mockReloadWaterWidget).toHaveBeenCalledTimes(1);
    });

    test('keeps a successful background sync successful when the widget refresh fails', async () => {
      Object.defineProperty(Platform, 'OS', {
        configurable: true,
        value: 'android',
      });
      healthService.loadHealthPreference.mockResolvedValue(false);
      mockFetchDailySummary.mockRejectedValue(
        new Error('daily summary unavailable')
      );
      const addLog = require('../../src/services/LogService')
        .addLog as jest.Mock;

      await expect(triggerManualSync()).resolves.toBeUndefined();

      expect(addLog).toHaveBeenCalledWith(
        '[Background Sync] Android widget refresh failed: daily summary unavailable',
        'ERROR'
      );
    });

    test('still refreshes the macro widget when the calorie widget write fails', async () => {
      Object.defineProperty(Platform, 'OS', {
        configurable: true,
        value: 'android',
      });
      healthService.loadHealthPreference.mockResolvedValue(false);
      mockFetchDailySummary.mockResolvedValue(widgetSummaryResponse);
      mockSetCalorieSnapshot.mockRejectedValue(
        new Error('calorie widget unavailable')
      );

      await expect(triggerManualSync()).resolves.toBeUndefined();

      expect(mockSetMacroSnapshot).toHaveBeenCalledTimes(1);
      expect(mockReloadMacroWidget).toHaveBeenCalledTimes(1);
    });
  });

  describe('stale-cursor clamp and dead-client reporting (#2191)', () => {
    const addLog = require('../../src/services/LogService').addLog as jest.Mock;

    const logsMatching = (needle: string) =>
      addLog.mock.calls.filter(([m]: [string]) => String(m).includes(needle));

    test('warns, with the uncovered span, when a stale cursor is clamped', async () => {
      const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
      storage.loadLastSyncedTime.mockResolvedValue(ninetyDaysAgo.toISOString());
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);

      await triggerManualSync();

      // Silently skipping ~76 days of catch-up is the part that would be a
      // surprise; the clamp itself is deliberate.
      const warnings = logsMatching('are NOT covered here');
      expect(warnings).toHaveLength(1);
      expect(warnings[0][1]).toBe('WARNING');
      expect(String(warnings[0][0])).toMatch(/History Import/);
    });

    test('says nothing about clamping on an ordinary run', async () => {
      storage.loadLastSyncedTime.mockResolvedValue(new Date().toISOString());
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);

      await triggerManualSync();

      expect(logsMatching('are NOT covered here')).toHaveLength(0);
    });

    test('summarises a dead Health Connect client once per run', async () => {
      storage.loadLastSyncedTime.mockResolvedValue(null);
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      healthService.getClientUnavailableCount.mockReturnValue(7);

      await triggerManualSync();

      const summary = logsMatching('Health Connect was unavailable');
      expect(summary).toHaveLength(1);
      expect(String(summary[0][0])).toMatch(/retry next cycle/);
    });

    test('says nothing when the client was healthy', async () => {
      storage.loadLastSyncedTime.mockResolvedValue(null);
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      healthService.getClientUnavailableCount.mockReturnValue(0);

      await triggerManualSync();

      expect(logsMatching('Health Connect was unavailable')).toHaveLength(0);
    });

    test.each(['manual-sync', 'healthDataSync'])(
      'initializes Health Connect before collecting health data for %s',
      async (taskId) => {
        storage.loadLastSyncedTime.mockResolvedValue(null);
        healthService.loadHealthPreference.mockResolvedValue(true);
        healthService.getAggregatedStepsByDate.mockResolvedValue([]);
        setAppState('background');

        await performBackgroundSync(taskId);

        expect(
          healthService.initHealthConnect.mock.invocationCallOrder[0]
        ).toBeLessThan(
          healthService.getAggregatedStepsByDate.mock.invocationCallOrder[0]
        );
      }
    );

    test('leaves the sync cursor unchanged and skips reads when initialization fails', async () => {
      storage.loadLastSyncedTime.mockResolvedValue('2024-01-14T14:30:00Z');
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.initHealthConnect.mockResolvedValue(false);
      setAppState('background');

      await performBackgroundSync('healthDataSync');

      expect(healthService.readCumulativeByDay).not.toHaveBeenCalled();
      expect(healthService.readHealthRecords).not.toHaveBeenCalled();
      expect(healthService.readMinMaxAvgByDayDetailed).not.toHaveBeenCalled();
      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
      expect(logsMatching('initialization failed')).toHaveLength(1);
    });

    test('approval after a paused snapshot waits until the next run, without blocking exports', async () => {
      // Later reads would all see approval. Never start halfway through the selection.
      jest.mocked(importDecision).mockResolvedValueOnce('pending');
      healthService.loadHealthPreference.mockResolvedValue(true);
      await performBackgroundSync('healthDataSync');
      expect(runWriteback).toHaveBeenCalledTimes(1);
      expect(storage.loadLastSyncedTime).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(healthService.loadHealthPreference).not.toHaveBeenCalledWith(
        'isStepsSyncEnabled',
        'permission'
      );
    });

    test('an unavailable import cursor cannot block export-only sync', async () => {
      storage.loadLastSyncedTime.mockResolvedValue(undefined);
      healthService.loadHealthPreference.mockImplementation(
        async (key: string) => key === 'writebackNutritionEnabled'
      );
      await performBackgroundSync('healthDataSync');

      expect(runWriteback).toHaveBeenCalledTimes(1);
      expect(storage.loadLastSyncedTime).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
      expect(api.syncHealthData).not.toHaveBeenCalled();
    });

    test('does not initialize Health Connect when no metrics are enabled', async () => {
      healthService.loadHealthPreference.mockResolvedValue(false);

      await performBackgroundSync('healthDataSync');

      expect(healthService.initHealthConnect).not.toHaveBeenCalled();
    });
  });

  describe('telemetry budget (regression: manual sync must not silently cap itself)', () => {
    test('triggerManualSync runs uncapped and interactive', async () => {
      storage.loadLastSyncedTime.mockResolvedValue(null);
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);

      const createCtxSpy = jest.spyOn(
        telemetryBudget,
        'createTelemetryRunContext'
      );

      await triggerManualSync();

      // triggerManualSync ('manual-sync') must not fall through to the same
      // capped/non-interactive shape as the real OS background task and the
      // iOS silent-delivery observer — a user explicitly tapping "sync now"
      // would get a route-consent dialog silently suppressed and telemetry
      // capped at BACKGROUND_TELEMETRY_BUDGET workouts, with no indication why.
      expect(createCtxSpy).toHaveBeenCalled();
      const runCtx = createCtxSpy.mock.results[0]
        .value as telemetryBudget.TelemetryRunContext;
      expect(createCtxSpy.mock.calls[0]).toEqual([]);
      expect(runCtx.interactive).toBe(true);
      for (
        let i = 0;
        i < telemetryBudget.BACKGROUND_TELEMETRY_BUDGET + 1;
        i++
      ) {
        expect(runCtx.claim()).toBe(true);
      }
    });
  });

  describe('Date windows', () => {
    test('uses 24h ago when no prior sync exists', async () => {
      storage.loadLastSyncedTime.mockResolvedValue(null);
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);

      await triggerManualSync();

      const now = new Date('2024-01-15T14:30:00Z');
      const expectedSessionStart = new Date(
        now.getTime() - 24 * 60 * 60 * 1000 - 6 * 60 * 60 * 1000
      );
      const expectedAggregatedStart = new Date(expectedSessionStart);
      expectedAggregatedStart.setHours(0, 0, 0, 0);

      expect(healthService.getAggregatedStepsByDate).toHaveBeenCalledWith(
        expectedAggregatedStart,
        now
      );
    });

    test('uses lastSyncedTime with 6h overlap for session queries', async () => {
      const lastSynced = new Date('2024-01-15T08:00:00Z');
      storage.loadLastSyncedTime.mockResolvedValue(lastSynced.toISOString());
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.readHealthRecords.mockResolvedValue([{ value: 480 }]);

      await triggerManualSync();

      const now = new Date('2024-01-15T14:30:00Z');
      const expectedSessionStart = new Date(
        lastSynced.getTime() - 6 * 60 * 60 * 1000
      );

      expect(healthService.readHealthRecords).toHaveBeenCalledWith(
        'SleepSession',
        expectedSessionStart,
        now
      );
    });

    test('uses start-of-day for min-max-avg raw reads (issue #1978)', async () => {
      const lastSynced = new Date('2024-01-15T08:00:00Z');
      storage.loadLastSyncedTime.mockResolvedValue(lastSynced.toISOString());
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.readHealthRecords.mockResolvedValue([{ value: 72 }]);

      await triggerManualSync();

      const now = new Date('2024-01-15T14:30:00Z');
      const sessionStart = new Date(lastSynced.getTime() - 6 * 60 * 60 * 1000);
      const expectedAggregatedStart = new Date(sessionStart);
      expectedAggregatedStart.setHours(0, 0, 0, 0);

      // A mid-day start would recompute heart_rate_min over a partial day and
      // overwrite the server's full-day value (losing the overnight low).
      expect(healthService.readHealthRecords).toHaveBeenCalledWith(
        'HeartRate',
        expectedAggregatedStart,
        now
      );
    });

    test('uses start-of-day for aggregated metrics', async () => {
      const lastSynced = new Date('2024-01-15T08:00:00Z');
      storage.loadLastSyncedTime.mockResolvedValue(lastSynced.toISOString());
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);

      await triggerManualSync();

      const now = new Date('2024-01-15T14:30:00Z');
      const sessionStart = new Date(lastSynced.getTime() - 6 * 60 * 60 * 1000);
      const expectedAggregatedStart = new Date(sessionStart);
      expectedAggregatedStart.setHours(0, 0, 0, 0);

      expect(healthService.getAggregatedStepsByDate).toHaveBeenCalledWith(
        expectedAggregatedStart,
        now
      );
    });
  });

  describe('Metric routing', () => {
    beforeEach(() => {
      storage.loadLastSyncedTime.mockResolvedValue(
        new Date('2024-01-15T08:00:00Z').toISOString()
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      healthService.getAggregatedActiveCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedTotalCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedDistanceByDate.mockResolvedValue([]);
      healthService.getAggregatedFloorsClimbedByDate.mockResolvedValue([]);
      healthService.readHealthRecords.mockResolvedValue([]);
    });

    test('routes Steps to getAggregatedStepsByDate', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isStepsSyncEnabled')
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);

      await triggerManualSync();

      expect(healthService.getAggregatedStepsByDate).toHaveBeenCalled();
      expect(healthService.readHealthRecords).not.toHaveBeenCalledWith(
        'Steps',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        [{ value: 5000 }],
        expect.objectContaining({ recordType: 'Steps' })
      );
    });

    test('routes ActiveCaloriesBurned to getAggregatedActiveCaloriesByDate', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isActiveCaloriesSyncEnabled')
      );
      healthService.getAggregatedActiveCaloriesByDate.mockResolvedValue([
        { value: 300 },
      ]);

      await triggerManualSync();

      expect(
        healthService.getAggregatedActiveCaloriesByDate
      ).toHaveBeenCalled();
      expect(healthService.readHealthRecords).not.toHaveBeenCalledWith(
        'ActiveCaloriesBurned',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        [{ value: 300 }],
        expect.objectContaining({ recordType: 'ActiveCaloriesBurned' })
      );
    });

    test('routes TotalCaloriesBurned to getAggregatedTotalCaloriesByDate', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isTotalCaloriesSyncEnabled')
      );
      healthService.getAggregatedTotalCaloriesByDate.mockResolvedValue([
        { value: 1800 },
      ]);

      await triggerManualSync();

      expect(healthService.getAggregatedTotalCaloriesByDate).toHaveBeenCalled();
      expect(healthService.readHealthRecords).not.toHaveBeenCalledWith(
        'TotalCaloriesBurned',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        [{ value: 1800 }],
        expect.objectContaining({ recordType: 'TotalCaloriesBurned' })
      );
    });

    test('routes Distance to getAggregatedDistanceByDate', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isDistanceSyncEnabled')
      );
      healthService.getAggregatedDistanceByDate.mockResolvedValue([
        { value: 5.2 },
      ]);

      await triggerManualSync();

      expect(healthService.getAggregatedDistanceByDate).toHaveBeenCalled();
      expect(healthService.readHealthRecords).not.toHaveBeenCalledWith(
        'Distance',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        [{ value: 5.2 }],
        expect.objectContaining({ recordType: 'Distance' })
      );
    });

    test('routes FloorsClimbed to getAggregatedFloorsClimbedByDate', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isFloorsClimbedSyncEnabled')
      );
      healthService.getAggregatedFloorsClimbedByDate.mockResolvedValue([
        { value: 10 },
      ]);

      await triggerManualSync();

      expect(healthService.getAggregatedFloorsClimbedByDate).toHaveBeenCalled();
      expect(healthService.readHealthRecords).not.toHaveBeenCalledWith(
        'FloorsClimbed',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        [{ value: 10 }],
        expect.objectContaining({ recordType: 'FloorsClimbed' })
      );
    });

    test('routes HeartRate through the native day-statistics read when a spec exists', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isHeartRateSyncEnabled')
      );
      const statsRecords = [
        {
          value: 48,
          type: 'heart_rate_min',
          date: '2024-01-15',
          unit: 'bpm',
          source: 'HealthKit',
        },
        {
          value: 120,
          type: 'heart_rate_max',
          date: '2024-01-15',
          unit: 'bpm',
          source: 'HealthKit',
        },
        {
          value: 72.4,
          type: 'heart_rate_avg',
          date: '2024-01-15',
          unit: 'bpm',
          source: 'HealthKit',
        },
      ];
      healthService.readMinMaxAvgByDayDetailed.mockResolvedValueOnce({
        records: statsRecords,
      });

      await triggerManualSync();

      // Day-aligned window (aggregatedStartDate), NOT the raw session window: the stats
      // read emits full-day min/max/avg values.
      const sessionStart = new Date(
        new Date('2024-01-15T08:00:00Z').getTime() - 6 * 60 * 60 * 1000
      );
      const expectedAggregatedStart = new Date(sessionStart);
      expectedAggregatedStart.setHours(0, 0, 0, 0);
      expect(healthService.readMinMaxAvgByDayDetailed).toHaveBeenCalledWith(
        expect.objectContaining({ recordType: 'HeartRate' }),
        expectedAggregatedStart,
        new Date('2024-01-15T14:30:00Z')
      );

      // Output is already day-aggregated — no raw read, no transform, no re-aggregation.
      expect(healthService.readHealthRecords).not.toHaveBeenCalledWith(
        'HeartRate',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.aggregateByDay).not.toHaveBeenCalled();
      expect(api.syncHealthData).toHaveBeenCalledWith(
        statsRecords,
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(storage.saveLastSyncedTime).toHaveBeenCalled();
    });

    test('routes HeartRate through readHealthRecords then aggregateByDay when no spec exists', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isHeartRateSyncEnabled')
      );
      const rawHeartRate = [{ value: 72 }, { value: 75 }];
      const transformedHeartRate = [
        { value: 72, type: 'heart_rate', date: '2024-01-15', unit: 'bpm' },
        { value: 75, type: 'heart_rate', date: '2024-01-15', unit: 'bpm' },
      ];
      const aggregatedHeartRate = [
        { value: 72, type: 'heart_rate_min', date: '2024-01-15', unit: 'bpm' },
        { value: 75, type: 'heart_rate_max', date: '2024-01-15', unit: 'bpm' },
        {
          value: 73.5,
          type: 'heart_rate_avg',
          date: '2024-01-15',
          unit: 'bpm',
        },
      ];
      healthService.readHealthRecords.mockResolvedValue(rawHeartRate);
      healthService.transformHealthRecords.mockReturnValue(
        transformedHeartRate
      );
      healthService.aggregateByDay.mockReturnValue(aggregatedHeartRate);

      await triggerManualSync();

      expect(healthService.readHealthRecords).toHaveBeenCalledWith(
        'HeartRate',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        rawHeartRate,
        expect.objectContaining({ recordType: 'HeartRate' })
      );
      expect(healthService.aggregateByDay).toHaveBeenCalledWith(
        transformedHeartRate,
        'heart_rate',
        'bpm',
        'min-max-avg'
      );
    });

    test('routes SleepSession through readHealthRecords then aggregateSleepSessions', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isSleepSyncEnabled')
      );
      const rawSleep = [{ duration: 28800 }];
      const aggregatedSleep = [{ totalDuration: 28800 }];
      healthService.readHealthRecords.mockResolvedValue(rawSleep);
      healthService.aggregateSleepSessions.mockReturnValue(aggregatedSleep);

      await triggerManualSync();

      expect(healthService.readHealthRecords).toHaveBeenCalledWith(
        'SleepSession',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.aggregateSleepSessions).toHaveBeenCalledWith(
        rawSleep
      );
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        aggregatedSleep,
        expect.objectContaining({ recordType: 'SleepSession' })
      );
    });

    test('routes ExerciseSession through readHealthRecords then enrichExerciseSessions', async () => {
      // Regression: background sync used to skip enrichment entirely, so Android
      // background exercise entries landed on the server without calories/distance
      // while foreground entries had them.
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isExerciseSyncEnabled')
      );
      const rawSessions = [{ exerciseType: 56 }];
      const enrichedSessions = [
        { exerciseType: 56, ENERGY_TOTAL: { inKilocalories: 320 } },
      ];
      healthService.readHealthRecords.mockResolvedValue(rawSessions);
      healthService.enrichExerciseSessions.mockResolvedValue(enrichedSessions);

      await triggerManualSync();

      expect(healthService.readHealthRecords).toHaveBeenCalledWith(
        'ExerciseSession',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.enrichExerciseSessions).toHaveBeenCalledWith(
        rawSessions
      );
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        enrichedSessions,
        expect.objectContaining({ recordType: 'ExerciseSession' })
      );
    });

    test('does not enrich when the ExerciseSession read returns no records', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isExerciseSyncEnabled')
      );
      healthService.readHealthRecords.mockResolvedValue([]);

      await triggerManualSync();

      expect(healthService.enrichExerciseSessions).not.toHaveBeenCalled();
    });

    test('routes BasalMetabolicRate to the raw path when the provider reports no capability', async () => {
      // BMR carries readKind 'cumulative-day' (intent), but a provider with no native
      // aggregation for it returns null (Android). The metric must fall back to raw
      // records — null is capability-missing, never a query failure.
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isBmrSyncEnabled')
      );
      const rawBmr = [{ basalMetabolicRate: { inKilocaloriesPerDay: 1650 } }];
      healthService.readHealthRecords.mockResolvedValue(rawBmr);

      await triggerManualSync();

      expect(healthService.readCumulativeByDay).toHaveBeenCalledWith(
        expect.objectContaining({ recordType: 'BasalMetabolicRate' }),
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.readHealthRecords).toHaveBeenCalledWith(
        'BasalMetabolicRate',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        rawBmr,
        expect.objectContaining({ recordType: 'BasalMetabolicRate' })
      );
    });

    test('routes Weight through readHealthRecords without post-processing', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isWeightSyncEnabled')
      );
      const rawWeight = [{ value: 75.5 }];
      healthService.readHealthRecords.mockResolvedValue(rawWeight);

      await triggerManualSync();

      expect(healthService.readHealthRecords).toHaveBeenCalledWith(
        'Weight',
        expect.any(Date),
        expect.any(Date)
      );
      expect(healthService.aggregateByDay).not.toHaveBeenCalled();
      expect(healthService.aggregateSleepSessions).not.toHaveBeenCalled();
      expect(healthService.enrichExerciseSessions).not.toHaveBeenCalled();
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        rawWeight,
        expect.objectContaining({ recordType: 'Weight' })
      );
    });
  });

  describe('Filtering', () => {
    beforeEach(() => {
      storage.loadLastSyncedTime.mockResolvedValue(
        new Date('2024-01-15T08:00:00Z').toISOString()
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      healthService.getAggregatedActiveCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedTotalCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedDistanceByDate.mockResolvedValue([]);
      healthService.getAggregatedFloorsClimbedByDate.mockResolvedValue([]);
      healthService.readHealthRecords.mockResolvedValue([]);
    });

    test('skips disabled metrics', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);

      await triggerManualSync();

      expect(healthService.getAggregatedStepsByDate).toHaveBeenCalled();
      expect(
        healthService.getAggregatedActiveCaloriesByDate
      ).not.toHaveBeenCalled();
      expect(healthService.readHealthRecords).not.toHaveBeenCalled();
    });

    test('skips raw metrics with empty results', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled' || key === 'isHeartRateSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.readHealthRecords.mockResolvedValue([]);
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);

      await triggerManualSync();

      expect(healthService.transformHealthRecords).toHaveBeenCalledTimes(1);
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        [{ value: 5000 }],
        expect.objectContaining({ recordType: 'Steps' })
      );
    });

    test('skips raw metrics with null results', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled' || key === 'isHeartRateSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.readHealthRecords.mockResolvedValue(null);
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);

      await triggerManualSync();

      expect(healthService.transformHealthRecords).toHaveBeenCalledTimes(1);
      expect(healthService.transformHealthRecords).toHaveBeenCalledWith(
        [{ value: 5000 }],
        expect.objectContaining({ recordType: 'Steps' })
      );
    });

    test('skips metrics with empty transformed results', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled' || key === 'isHeartRateSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.readHealthRecords.mockResolvedValue([{ value: 72 }]);
      healthService.transformHealthRecords.mockImplementation(
        (data, metric) => {
          if (metric.recordType === 'Steps') return data;
          return [];
        }
      );

      await triggerManualSync();

      expect(api.syncHealthData).toHaveBeenCalledWith(
        [{ value: 5000 }],
        expect.objectContaining({ current: expect.any(Function) })
      );
    });
  });

  describe('API call', () => {
    beforeEach(() => {
      storage.loadLastSyncedTime.mockResolvedValue(
        new Date('2024-01-15T08:00:00Z').toISOString()
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      healthService.getAggregatedActiveCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedTotalCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedDistanceByDate.mockResolvedValue([]);
      healthService.getAggregatedFloorsClimbedByDate.mockResolvedValue([]);
      healthService.readHealthRecords.mockResolvedValue([]);
    });

    test('sends collected data and saves timestamp when data exists', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled' || key === 'isHeartRateSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.readHealthRecords.mockImplementation((type: string) => {
        if (type === 'HeartRate')
          return Promise.resolve([{ value: 72 }, { value: 75 }]);
        return Promise.resolve([]);
      });
      healthService.transformHealthRecords.mockImplementation(
        (data: unknown[]) => data
      );
      healthService.aggregateByDay.mockImplementation(
        (data: unknown[]) => data
      );
      api.syncHealthData.mockResolvedValue(undefined);

      await triggerManualSync();

      expect(api.syncHealthData).toHaveBeenCalledWith(
        expect.arrayContaining([{ value: 5000 }, { value: 72 }]),
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(mockRefreshHealthSyncCache).toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).toHaveBeenCalled();
    });

    test('does not call API or save timestamp when no data collected', async () => {
      healthService.loadHealthPreference.mockResolvedValue(false);

      await triggerManualSync();

      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(mockRefreshHealthSyncCache).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('propagates error when api.syncHealthData throws', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isStepsSyncEnabled')
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.transformHealthRecords.mockImplementation((data) => data);
      api.syncHealthData.mockRejectedValue(new Error('Network error'));

      await expect(triggerManualSync()).rejects.toThrow('Network error');
      expect(mockRefreshHealthSyncCache).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('does not call API when all metrics return empty', async () => {
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      healthService.readHealthRecords.mockResolvedValue([]);

      await triggerManualSync();

      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(mockRefreshHealthSyncCache).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('refreshes caches even when timestamp save is skipped after a timeout', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled' ||
          key === 'isActiveCaloriesSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.getAggregatedStepsByDate.mockRejectedValue(
        new TimeoutError('Background query for Steps', 60_000)
      );
      healthService.getAggregatedActiveCaloriesByDate.mockResolvedValue([
        { value: 300 },
      ]);
      healthService.transformHealthRecords.mockImplementation(
        (data: unknown[]) => data
      );

      await triggerManualSync();

      expect(api.syncHealthData).toHaveBeenCalledWith(
        [{ value: 300 }],
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(mockRefreshHealthSyncCache).toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('holds the cursor when the day-statistics read reports an error', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled' || key === 'isHeartRateSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.readMinMaxAvgByDayDetailed.mockResolvedValueOnce({
        records: [],
        error: 'Protected health data is inaccessible',
      });
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.transformHealthRecords.mockImplementation(
        (data: unknown[]) => data
      );

      await triggerManualSync();

      expect(api.syncHealthData).toHaveBeenCalledWith(
        [{ value: 5000 }],
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('syncs collected data but skips timestamp save when a metric read is partial', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled' ||
          key === 'isActiveCaloriesSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      // First cumulative read (Steps) reports a partial-read error envelope; the
      // second (ActiveCalories) succeeds. Error envelopes come from the provider —
      // never null, which is reserved for capability-missing fallback.
      healthService.readCumulativeByDay
        .mockResolvedValueOnce({
          records: [],
          error: 'startTime must be before endTime',
        })
        .mockResolvedValueOnce({ records: [{ value: 300 }] });
      healthService.transformHealthRecords.mockImplementation(
        (data: unknown[]) => data
      );

      await triggerManualSync();

      expect(api.syncHealthData).toHaveBeenCalledWith(
        [{ value: 300 }],
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(mockRefreshHealthSyncCache).toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('an observer wake-up still requires a live account before reading or uploading', async () => {
      const { healthImportAccount } = jest.requireMock(
        '../../src/services/shared/writebackAccount'
      );
      healthImportAccount.mockResolvedValueOnce(null);
      healthService.loadHealthPreference.mockResolvedValue(true);
      await performBackgroundSync('healthkit-observer');
      expect(healthImportAccount).toHaveBeenCalled();
      expect(
        jest.requireMock('../../src/services/LogService').addLog
      ).toHaveBeenCalledWith(
        '[Background Sync] Skipping sync because the account could not be verified.',
        'WARNING'
      );
      expect(healthService.initHealthConnect).not.toHaveBeenCalled();
      expect(healthService.readHealthRecords).not.toHaveBeenCalled();
      expect(healthService.readCumulativeByDay).not.toHaveBeenCalled();
      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('does not replace an unreadable cursor with a first sync window', async () => {
      storage.loadLastSyncedTime.mockResolvedValueOnce(undefined);
      healthService.loadHealthPreference.mockResolvedValue(true);
      await triggerManualSync();
      expect(storage.loadLastSyncedTime).toHaveBeenCalled();
      expect(healthService.initHealthConnect).not.toHaveBeenCalled();
      expect(healthService.readHealthRecords).not.toHaveBeenCalled();
      expect(healthService.readCumulativeByDay).not.toHaveBeenCalled();
      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('reads the verified profile’s cursor for enabled imports', async () => {
      healthService.loadHealthPreference.mockImplementation(
        async (key: string) => key === 'isStepsSyncEnabled'
      );
      storage.loadLastSyncedTime.mockResolvedValueOnce(undefined);
      await triggerManualSync();
      expect(storage.loadLastSyncedTime).toHaveBeenCalledWith('wb:test:');
    });

    test('a new profile cannot inherit an enabled device switch or another profile’s cursor', async () => {
      const { healthImportAccount } = jest.requireMock(
        '../../src/services/shared/writebackAccount'
      );
      healthImportAccount.mockResolvedValueOnce({
        key: (key: string) => 'wb:profile-b:' + key,
        importKey: (key: string) => 'wb:profile-b:' + key,
        current: () => true,
        check: () => {},
      });
      healthService.loadHealthPreference.mockImplementation(
        async (key: string) =>
          key === 'isStepsSyncEnabled' ||
          key === 'wb:profile-a:isStepsSyncEnabled'
      );
      await triggerManualSync();
      expect(storage.loadLastSyncedTime).not.toHaveBeenCalled();
      expect(healthService.loadHealthPreference).toHaveBeenCalledWith(
        'wb:profile-b:isStepsSyncEnabled',
        'permission'
      );
      expect(healthService.readCumulativeByDay).not.toHaveBeenCalled();
      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('does not refresh caches when sync finishes in the background', async () => {
      setAppState('background');
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.transformHealthRecords.mockImplementation(
        (data: unknown[]) => data
      );

      await triggerManualSync();

      expect(api.syncHealthData).toHaveBeenCalledWith(
        [{ value: 5000 }],
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(mockRefreshHealthSyncCache).not.toHaveBeenCalled();
      expect(storage.savePendingHealthSyncCacheRefresh).toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).toHaveBeenCalled();
    });

    test('flushes the pending refresh if the app becomes active while saving it', async () => {
      setAppState('background');
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.transformHealthRecords.mockImplementation(
        (data: unknown[]) => data
      );
      storage.savePendingHealthSyncCacheRefresh.mockImplementation(async () => {
        setAppState('active');
        storage.consumePendingHealthSyncCacheRefresh.mockResolvedValueOnce(
          true
        );
      });

      await triggerManualSync();

      expect(storage.savePendingHealthSyncCacheRefresh).toHaveBeenCalled();
      expect(storage.consumePendingHealthSyncCacheRefresh).toHaveBeenCalled();
      expect(mockRefreshHealthSyncCache).toHaveBeenCalledTimes(1);
    });

    test('flushes pending refresh when the app becomes active', async () => {
      storage.consumePendingHealthSyncCacheRefresh.mockResolvedValue(true);

      const refreshed = await flushPendingHealthSyncCacheRefresh();

      expect(refreshed).toBe(true);
      expect(storage.consumePendingHealthSyncCacheRefresh).toHaveBeenCalled();
      expect(mockRefreshHealthSyncCache).toHaveBeenCalledTimes(1);
    });

    test('does not flush pending refresh while the app is backgrounded', async () => {
      setAppState('background');

      const refreshed = await flushPendingHealthSyncCacheRefresh();

      expect(refreshed).toBe(false);
      expect(
        storage.consumePendingHealthSyncCacheRefresh
      ).not.toHaveBeenCalled();
      expect(mockRefreshHealthSyncCache).not.toHaveBeenCalled();
    });
  });

  describe('Per-metric errors', () => {
    beforeEach(() => {
      storage.loadLastSyncedTime.mockResolvedValue(
        new Date('2024-01-15T08:00:00Z').toISOString()
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      healthService.getAggregatedActiveCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedTotalCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedDistanceByDate.mockResolvedValue([]);
      healthService.getAggregatedFloorsClimbedByDate.mockResolvedValue([]);
      healthService.readHealthRecords.mockResolvedValue([]);
    });

    test('continues with remaining metrics when one throws', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled' || key === 'isHeartRateSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.getAggregatedStepsByDate.mockRejectedValue(
        new Error('Steps fetch failed')
      );
      healthService.readHealthRecords.mockImplementation((type: string) => {
        if (type === 'HeartRate') return Promise.resolve([{ value: 72 }]);
        return Promise.resolve([]);
      });
      healthService.transformHealthRecords.mockImplementation(
        (data: unknown[]) => data
      );
      healthService.aggregateByDay.mockImplementation(
        (data: unknown[]) => data
      );

      await triggerManualSync();

      expect(healthService.readHealthRecords).toHaveBeenCalled();
      expect(api.syncHealthData).toHaveBeenCalledWith(
        [{ value: 72 }],
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('completes sync even when all metrics throw', async () => {
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockRejectedValue(
        new Error('Aggregation failed')
      );
      healthService.readHealthRecords.mockRejectedValue(
        new Error('Read failed')
      );

      await triggerManualSync();

      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('continues when aggregation post-processing throws', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled' || key === 'isHeartRateSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.readHealthRecords.mockImplementation((type: string) => {
        if (type === 'HeartRate') return Promise.resolve([{ value: 72 }]);
        return Promise.resolve([]);
      });
      healthService.transformHealthRecords.mockImplementation(
        (data: unknown[]) => data
      );
      healthService.aggregateByDay.mockImplementation(() => {
        throw new Error('Aggregation logic failed');
      });

      await triggerManualSync();

      expect(api.syncHealthData).toHaveBeenCalledWith(
        [{ value: 5000 }],
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('continues when transformation throws', async () => {
      healthService.loadHealthPreference.mockImplementation((key: string) => {
        return key === 'isStepsSyncEnabled' || key === 'isHeartRateSyncEnabled'
          ? Promise.resolve(true)
          : Promise.resolve(false);
      });
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.readHealthRecords.mockImplementation((type: string) => {
        if (type === 'HeartRate') return Promise.resolve([{ value: 72 }]);
        return Promise.resolve([]);
      });
      healthService.transformHealthRecords.mockImplementation(
        (data: unknown[], metric: { recordType: string }) => {
          if (metric.recordType === 'HeartRate')
            throw new Error('Transform failed');
          return data;
        }
      );

      await triggerManualSync();

      expect(api.syncHealthData).toHaveBeenCalledWith(
        [{ value: 5000 }],
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });
  });

  describe('Backfill guard', () => {
    beforeEach(() => {
      storage.loadLastSyncedTime.mockResolvedValue(
        new Date('2024-01-15T08:00:00Z').toISOString()
      );
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.getAggregatedActiveCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedTotalCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedDistanceByDate.mockResolvedValue([]);
      healthService.getAggregatedFloorsClimbedByDate.mockResolvedValue([]);
      healthService.readHealthRecords.mockResolvedValue([]);
      healthService.transformHealthRecords.mockImplementation(
        (data: unknown[]) => data
      );
    });

    test('skips the entire sync while a history-import backfill is running', async () => {
      setBackfillRunning(true);
      try {
        await triggerManualSync();
      } finally {
        setBackfillRunning(false);
      }

      expect(storage.loadLastSyncedTime).not.toHaveBeenCalled();
      expect(healthService.getAggregatedStepsByDate).not.toHaveBeenCalled();
      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('a held auto-sync claim without a backfill still syncs (iOS observer claim-then-call path)', async () => {
      const release = tryClaimAutoSync();
      expect(release).not.toBeNull();
      try {
        await triggerManualSync();
      } finally {
        release?.();
      }

      expect(api.syncHealthData).toHaveBeenCalledWith(
        [{ value: 5000 }],
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(storage.saveLastSyncedTime).toHaveBeenCalled();
    });

    test('marks a sync in flight for the whole run so a backfill cannot start mid-sync', async () => {
      const run = triggerManualSync();
      // Set synchronously on invocation, so a backfill starting at any await
      // point during the run observes it.
      expect(isSyncInFlight()).toBe(true);

      await run;

      expect(isSyncInFlight()).toBe(false);
    });
  });

  describe('Locked-device detection', () => {
    beforeEach(() => {
      storage.loadLastSyncedTime.mockResolvedValue(
        new Date('2024-01-15T08:00:00Z').toISOString()
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      healthService.getAggregatedActiveCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedTotalCaloriesByDate.mockResolvedValue([]);
      healthService.getAggregatedDistanceByDate.mockResolvedValue([]);
      healthService.getAggregatedFloorsClimbedByDate.mockResolvedValue([]);
      healthService.readHealthRecords.mockResolvedValue([]);
    });

    test('resets counter at start of sync', async () => {
      healthService.loadHealthPreference.mockResolvedValue(false);

      await triggerManualSync();

      expect(healthService.resetDatabaseInaccessibleCount).toHaveBeenCalled();
    });

    test('skips timestamp save when all queries are inaccessible and no data collected', async () => {
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getDatabaseInaccessibleCount.mockReturnValue(3);

      await triggerManualSync();

      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });

    test('proceeds with sync when some data collected despite inaccessible queries', async () => {
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.transformHealthRecords.mockImplementation((data) => data);
      healthService.getDatabaseInaccessibleCount.mockReturnValue(2);

      await triggerManualSync();

      expect(api.syncHealthData).toHaveBeenCalledWith(
        expect.arrayContaining([{ value: 5000 }]),
        expect.objectContaining({ current: expect.any(Function) })
      );
      expect(storage.saveLastSyncedTime).toHaveBeenCalled();
    });

    test('normal sync proceeds when inaccessible count is zero', async () => {
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.transformHealthRecords.mockImplementation((data) => data);
      healthService.getDatabaseInaccessibleCount.mockReturnValue(0);

      await triggerManualSync();

      expect(api.syncHealthData).toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).toHaveBeenCalled();
    });

    test('no data + no inaccessible errors = normal "no data" behavior', async () => {
      healthService.loadHealthPreference.mockResolvedValue(true);
      healthService.getDatabaseInaccessibleCount.mockReturnValue(0);

      await triggerManualSync();

      expect(api.syncHealthData).not.toHaveBeenCalled();
      expect(storage.saveLastSyncedTime).not.toHaveBeenCalled();
    });
  });

  describe('Medication reminders and the Medications switch (#3487)', () => {
    const mockFetchChoices = jest.mocked(fetchFeatureChoices);
    const mockListMedications = jest.mocked(listMedications);
    const mockListEntries = jest.mocked(listEntries);
    const mockReconcile = jest.mocked(reconcileMedicationReminders);
    const mockCancelOtherServers = jest.mocked(
      cancelMedicationRemindersOfOtherServers
    );
    const mockRetryPresses = jest.mocked(retryPendingMedicationActions);
    const medications = [{ id: 'med-1' }] as never;
    const entries = [{ id: 'entry-1' }] as never;
    const medicationsOn = { feature_choices: {} };
    const medicationsOff = {
      feature_choices: { mobile: { medications: false } },
    };

    // The app's own read of the choices landing in its query cache while the
    // background run is between its read and its reconcile.
    const appReadsChoicesMeanwhile = (data: typeof medicationsOn) => {
      jest.setSystemTime(Date.now() + 1_000);
      queryClient.setQueryData(featureChoicesQueryKey, data);
    };

    beforeEach(() => {
      __resetAppPreferencesStoreForTests();
      queryClient.clear();
      storage.loadLastSyncedTime.mockResolvedValue(
        new Date('2024-01-15T08:00:00Z').toISOString()
      );
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isStepsSyncEnabled')
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      mockListMedications.mockResolvedValue(medications);
      mockListEntries.mockResolvedValue(entries);
      mockReconcile.mockResolvedValue(undefined);
    });

    afterEach(() => {
      queryClient.clear();
    });

    test('schedules from fresh server data while Medications is on', async () => {
      mockFetchChoices.mockResolvedValue({
        feature_choices: { web: { medications: false } },
      });

      await triggerManualSync();

      expect(mockListMedications).toHaveBeenCalledWith({ activeOnly: true });
      expect(mockReconcile).toHaveBeenCalledTimes(1);
      expect(mockReconcile).toHaveBeenCalledWith(medications, entries, {
        active: true,
        serverId: 'test-config-id',
        accountGeneration: accountGeneration(),
      });
      expect(mockCancelOtherServers).not.toHaveBeenCalled();
      expect(mockRetryPresses).not.toHaveBeenCalled();
    });

    test('cancels the reminders without reading medications while Medications is off in the app', async () => {
      mockFetchChoices.mockResolvedValue(medicationsOff);

      await triggerManualSync();

      expect(mockListMedications).not.toHaveBeenCalled();
      expect(mockListEntries).not.toHaveBeenCalled();
      expect(mockReconcile).toHaveBeenCalledTimes(1);
      // Bound to the server read at the start, so a switch made meanwhile
      // cannot cancel another server's reminders.
      expect(mockReconcile).toHaveBeenCalledWith([], [], {
        active: false,
        serverId: 'test-config-id',
        accountGeneration: accountGeneration(),
      });
      expect(mockCancelOtherServers).not.toHaveBeenCalled();
      expect(mockRetryPresses).not.toHaveBeenCalled();
    });

    test('uses the default, on, with a server older than Features', async () => {
      // fetchFeatureChoices answers null for the 404 such a server sends.
      mockFetchChoices.mockResolvedValue(null);

      await triggerManualSync();

      expect(mockReconcile).toHaveBeenCalledWith(medications, entries, {
        active: true,
        serverId: 'test-config-id',
        accountGeneration: accountGeneration(),
      });
    });

    test.each([
      ['the read fails', () => Promise.reject(new Error('offline'))],
      ['the answer is empty', () => Promise.resolve(undefined as never)],
    ])(
      "leaves the active server's reminders as they are when %s",
      async (_label, answer) => {
        mockFetchChoices.mockImplementation(answer);

        await triggerManualSync();

        expect(mockReconcile).not.toHaveBeenCalled();
        expect(mockListMedications).not.toHaveBeenCalled();
        // Those of a server switched away from still stop, and the Taken /
        // Skip presses the skipped reconcile would have flushed are replayed.
        expect(mockCancelOtherServers).toHaveBeenCalledTimes(1);
        expect(mockRetryPresses).toHaveBeenCalledTimes(1);
      }
    );

    test('still cancels with reminders off, without reading the choices', async () => {
      useAppPreferencesStore.setState({ medicationRemindersEnabled: false });

      await triggerManualSync();

      expect(mockFetchChoices).not.toHaveBeenCalled();
      expect(mockListMedications).not.toHaveBeenCalled();
      expect(mockReconcile).toHaveBeenCalledWith([], [], { active: false });
      expect(mockCancelOtherServers).not.toHaveBeenCalled();
      expect(mockRetryPresses).not.toHaveBeenCalled();
    });

    test('binds its passes to the account signed in when it started reading', async () => {
      const startedUnder = accountGeneration();
      mockFetchChoices.mockResolvedValue(medicationsOn);
      mockListMedications.mockImplementation(async () => {
        // The person signs in to another account while the reads run.
        bumpAccountGeneration();
        return medications;
      });

      await triggerManualSync();

      expect(mockReconcile).toHaveBeenCalledWith(medications, entries, {
        active: true,
        serverId: 'test-config-id',
        accountGeneration: startedUnder,
      });
      expect(accountGeneration()).not.toBe(startedUnder);
    });

    describe('a newer read by the app wins', () => {
      test('does not schedule when the app learned Medications is off while the medications loaded', async () => {
        mockFetchChoices.mockResolvedValue(medicationsOn);
        mockListMedications.mockImplementation(async () => {
          appReadsChoicesMeanwhile(medicationsOff);
          return medications;
        });

        await triggerManualSync();

        expect(mockReconcile).not.toHaveBeenCalled();
      });

      test('does not cancel when the app learned Medications is on while the choices were read', async () => {
        mockFetchChoices.mockImplementation(async () => {
          appReadsChoicesMeanwhile(medicationsOn);
          return medicationsOff;
        });

        await triggerManualSync();

        expect(mockReconcile).not.toHaveBeenCalled();
      });

      test("ignores the app's read from before this run started", async () => {
        queryClient.setQueryData(featureChoicesQueryKey, medicationsOff, {
          updatedAt: Date.now() - 60_000,
        });
        mockFetchChoices.mockResolvedValue(medicationsOn);

        await triggerManualSync();

        expect(mockReconcile).toHaveBeenCalledTimes(1);
        expect(mockReconcile).toHaveBeenCalledWith(medications, entries, {
          active: true,
          serverId: 'test-config-id',
          accountGeneration: accountGeneration(),
        });
      });
    });
  });

  describe('Brushing reminders and the Oral care switch (#3487)', () => {
    const mockFetchChoices = jest.mocked(fetchFeatureChoices);
    const mockReconcileBrushing = jest.mocked(reconcileOralCareReminders);
    const mockReconcileMedications = jest.mocked(reconcileMedicationReminders);
    const oralCareOff = { feature_choices: { mobile: { oralCare: false } } };
    const brushingWanted = {
      oralCareRemindersEnabled: true,
      oralCareReminderTimes: ['07:30', '21:15'],
      notificationsEnabled: true,
    };

    beforeEach(() => {
      __resetAppPreferencesStoreForTests();
      queryClient.clear();
      storage.loadLastSyncedTime.mockResolvedValue(
        new Date('2024-01-15T08:00:00Z').toISOString()
      );
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isStepsSyncEnabled')
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      mockReconcileBrushing.mockResolvedValue(undefined);
      mockReconcileMedications.mockResolvedValue(undefined);
    });

    afterEach(() => {
      queryClient.clear();
    });

    test('schedules the brushing times while oral care is on', async () => {
      useAppPreferencesStore.setState(brushingWanted);
      mockFetchChoices.mockResolvedValue({ feature_choices: {} });

      await triggerManualSync();

      // Only when the scheduled ones are not already these times in this
      // language, so a run does not rewrite them every time.
      expect(mockReconcileBrushing).toHaveBeenCalledWith({
        mode: 'on',
        times: ['07:30', '21:15'],
        dismissDelivered: false,
        skipWhenCurrent: true,
      });
    });

    test('sets up the language before either kind of reminder is written, in a run with the app closed', async () => {
      useAppPreferencesStore.setState({
        ...brushingWanted,
        medicationRemindersEnabled: true,
        languagePreference: 'de',
      });
      mockFetchChoices.mockResolvedValue({ feature_choices: {} });
      const ensureI18n = jest
        .spyOn(i18nModule, 'ensureI18nInitialized')
        .mockResolvedValue(undefined);

      await triggerManualSync();

      expect(ensureI18n).toHaveBeenCalledWith('de');
      expect(ensureI18n.mock.invocationCallOrder[0]).toBeLessThan(
        mockReconcileMedications.mock.invocationCallOrder[0]
      );
      expect(ensureI18n.mock.invocationCallOrder[0]).toBeLessThan(
        mockReconcileBrushing.mock.invocationCallOrder[0]
      );
      ensureI18n.mockRestore();
    });

    test('stops them, clearing those shown, while oral care is off in the app', async () => {
      useAppPreferencesStore.setState(brushingWanted);
      mockFetchChoices.mockResolvedValue(oralCareOff);

      await triggerManualSync();

      expect(mockReconcileBrushing).toHaveBeenCalledWith({
        mode: 'off',
        times: ['07:30', '21:15'],
        dismissDelivered: true,
        skipWhenCurrent: true,
      });
      // The preferences are never written.
      expect(useAppPreferencesStore.getState()).toMatchObject(brushingWanted);
    });

    test('reads the choices once for both kinds of reminder', async () => {
      useAppPreferencesStore.setState({
        ...brushingWanted,
        medicationRemindersEnabled: true,
      });
      mockFetchChoices.mockResolvedValue(oralCareOff);

      await triggerManualSync();

      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockReconcileBrushing).toHaveBeenCalledTimes(1);
      // Medications stays on: only oral care was turned off.
      expect(mockReconcileMedications).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ active: true })
      );
    });

    test('reads the choices for brushing reminders alone', async () => {
      useAppPreferencesStore.setState({
        ...brushingWanted,
        medicationRemindersEnabled: false,
      });
      mockFetchChoices.mockResolvedValue(oralCareOff);

      await triggerManualSync();

      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockReconcileBrushing).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'off', dismissDelivered: true })
      );
      expect(mockReconcileMedications).toHaveBeenCalledWith([], [], {
        active: false,
      });
    });

    test.each([
      ['the read fails', () => Promise.reject(new Error('offline'))],
      ['the answer is empty', () => Promise.resolve(undefined as never)],
    ])('leaves them as they are when %s', async (_label, answer) => {
      useAppPreferencesStore.setState(brushingWanted);
      mockFetchChoices.mockImplementation(answer);

      await triggerManualSync();

      expect(mockReconcileBrushing).not.toHaveBeenCalled();
    });

    test('touches nothing with brushing reminders off', async () => {
      useAppPreferencesStore.setState({
        ...brushingWanted,
        oralCareRemindersEnabled: false,
        medicationRemindersEnabled: false,
      });

      await triggerManualSync();

      expect(mockFetchChoices).not.toHaveBeenCalled();
      expect(mockReconcileBrushing).not.toHaveBeenCalled();
    });

    test('leaves them to the app when it learned otherwise while the choices were read', async () => {
      useAppPreferencesStore.setState({
        ...brushingWanted,
        medicationRemindersEnabled: false,
      });
      mockFetchChoices.mockImplementation(async () => {
        jest.setSystemTime(Date.now() + 1_000);
        queryClient.setQueryData(featureChoicesQueryKey, {
          feature_choices: {},
        });
        return oralCareOff;
      });

      await triggerManualSync();

      expect(mockReconcileBrushing).not.toHaveBeenCalled();
    });

    test('still reconciles brushing reminders when the medication pass fails', async () => {
      useAppPreferencesStore.setState({
        ...brushingWanted,
        medicationRemindersEnabled: true,
      });
      mockFetchChoices.mockResolvedValue({ feature_choices: {} });
      mockReconcileMedications.mockRejectedValue(new Error('boom'));

      await triggerManualSync();

      expect(mockReconcileBrushing).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'on' })
      );
    });

    test('leaves them to the app when the account changes while the choices are read', async () => {
      useAppPreferencesStore.setState({
        ...brushingWanted,
        medicationRemindersEnabled: false,
      });
      mockFetchChoices.mockImplementation(async () => {
        // The person signs in to another account meanwhile.
        bumpAccountGeneration();
        return oralCareOff;
      });

      await triggerManualSync();

      expect(mockReconcileBrushing).not.toHaveBeenCalled();
    });

    test.each([
      [
        'no health metric is on',
        () => healthService.loadHealthPreference.mockResolvedValue(false),
      ],
      [
        'the health provider cannot start',
        () => healthService.initHealthConnect.mockResolvedValue(false),
      ],
    ])('still applies the switch when %s', async (_label, setUp) => {
      setUp();
      useAppPreferencesStore.setState({
        ...brushingWanted,
        medicationRemindersEnabled: true,
      });
      mockFetchChoices.mockResolvedValue(oralCareOff);

      await triggerManualSync();

      expect(mockReconcileBrushing).toHaveBeenCalledTimes(1);
      expect(mockReconcileBrushing).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'off', dismissDelivered: true })
      );
      expect(mockReconcileMedications).toHaveBeenCalledTimes(1);
    });

    test('still applies the switch when the health upload fails, and reports the failure', async () => {
      useAppPreferencesStore.setState({
        ...brushingWanted,
        medicationRemindersEnabled: true,
      });
      mockFetchChoices.mockResolvedValue(oralCareOff);
      healthService.getAggregatedStepsByDate.mockResolvedValue([
        { value: 5000 },
      ]);
      healthService.transformHealthRecords.mockImplementation((data) => data);
      api.syncHealthData.mockRejectedValue(new Error('Network error'));

      await expect(triggerManualSync()).rejects.toThrow('Network error');

      expect(api.syncHealthData).toHaveBeenCalled();
      expect(mockReconcileBrushing).toHaveBeenCalledTimes(1);
      expect(mockReconcileBrushing).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'off', dismissDelivered: true })
      );
      expect(mockReconcileMedications).toHaveBeenCalledTimes(1);
    });

    test('runs the reminder passes once in a run whose health sync goes through', async () => {
      useAppPreferencesStore.setState({
        ...brushingWanted,
        medicationRemindersEnabled: true,
      });
      mockFetchChoices.mockResolvedValue({ feature_choices: {} });

      await triggerManualSync();

      expect(healthService.getAggregatedStepsByDate).toHaveBeenCalled();
      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockReconcileBrushing).toHaveBeenCalledTimes(1);
      expect(mockReconcileMedications).toHaveBeenCalledTimes(1);
    });
  });

  describe('Fasting goal alerts and the Fasting switch (#3487)', () => {
    const mockFetchChoices = jest.mocked(fetchFeatureChoices);
    const mockHasStored = jest.mocked(hasStoredFastGoalNotification);
    const mockStop = jest.mocked(stopFastGoalNotifications);
    const mockNoteOff = jest.mocked(noteFastingSeenOffInBackground);
    const mockReconcileBrushing = jest.mocked(reconcileOralCareReminders);
    const fastingOff = { feature_choices: { mobile: { fasting: false } } };
    // Only the alert preferences on: no medication or brushing reminders, so
    // any read of the choices is for fasting.
    const alertsOnly = {
      notificationsEnabled: true,
      fastingGoalNotificationsEnabled: true,
      medicationRemindersEnabled: false,
      oralCareRemindersEnabled: false,
    };

    beforeEach(() => {
      __resetAppPreferencesStoreForTests();
      queryClient.clear();
      storage.loadLastSyncedTime.mockResolvedValue(
        new Date('2024-01-15T08:00:00Z').toISOString()
      );
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isStepsSyncEnabled')
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      mockHasStored.mockResolvedValue(true);
      mockStop.mockResolvedValue(undefined);
    });

    afterEach(() => {
      queryClient.clear();
      mockHasStored.mockResolvedValue(false);
    });

    test('stops them, clearing those shown, while fasting is off in the app', async () => {
      useAppPreferencesStore.setState(alertsOnly);
      mockFetchChoices.mockResolvedValue(fastingOff);

      await triggerManualSync();

      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockStop).toHaveBeenCalledTimes(1);
      // The app, if open, schedules nothing until it has read fasting on
      // again and then the fast.
      expect(mockNoteOff).toHaveBeenCalledTimes(1);
      expect(mockNoteOff.mock.invocationCallOrder[0]).toBeLessThan(
        mockStop.mock.invocationCallOrder[0]
      );
      // The preferences are never written.
      expect(useAppPreferencesStore.getState()).toMatchObject(alertsOnly);
    });

    test('never schedules them: fasting on leaves them to the app', async () => {
      useAppPreferencesStore.setState(alertsOnly);
      mockFetchChoices.mockResolvedValue({ feature_choices: {} });

      await triggerManualSync();

      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockStop).not.toHaveBeenCalled();
      expect(mockNoteOff).not.toHaveBeenCalled();
    });

    test.each([
      ['the read fails', () => Promise.reject(new Error('offline'))],
      ['the answer is empty', () => Promise.resolve(undefined as never)],
    ])('leaves them as they are when %s', async (_label, answer) => {
      useAppPreferencesStore.setState(alertsOnly);
      mockFetchChoices.mockImplementation(answer);

      await triggerManualSync();

      expect(mockStop).not.toHaveBeenCalled();
    });

    test('does not read the choices for them when no alert is on record', async () => {
      useAppPreferencesStore.setState(alertsOnly);
      mockHasStored.mockResolvedValue(false);
      mockFetchChoices.mockResolvedValue(fastingOff);

      await triggerManualSync();

      expect(mockFetchChoices).not.toHaveBeenCalled();
      expect(mockStop).not.toHaveBeenCalled();
    });

    test.each([
      ['the fasting goal alerts', { fastingGoalNotificationsEnabled: false }],
      ['notifications', { notificationsEnabled: false }],
    ])(
      'does not read the choices for them with %s off in the app',
      async (_label, off) => {
        useAppPreferencesStore.setState({ ...alertsOnly, ...off });
        mockFetchChoices.mockResolvedValue(fastingOff);

        await triggerManualSync();

        expect(mockFetchChoices).not.toHaveBeenCalled();
        expect(mockStop).not.toHaveBeenCalled();
      }
    );

    test('leaves them to the app when it learned otherwise while the choices were read', async () => {
      useAppPreferencesStore.setState(alertsOnly);
      mockFetchChoices.mockImplementation(async () => {
        jest.setSystemTime(Date.now() + 1_000);
        queryClient.setQueryData(featureChoicesQueryKey, {
          feature_choices: {},
        });
        return fastingOff;
      });

      await triggerManualSync();

      expect(mockStop).not.toHaveBeenCalled();
      expect(mockNoteOff).not.toHaveBeenCalled();
    });

    test('leaves them to the app when the account changes while the choices are read', async () => {
      useAppPreferencesStore.setState(alertsOnly);
      mockFetchChoices.mockImplementation(async () => {
        // The person signs in to another account meanwhile.
        bumpAccountGeneration();
        return fastingOff;
      });

      await triggerManualSync();

      expect(mockStop).not.toHaveBeenCalled();
      expect(mockNoteOff).not.toHaveBeenCalled();
    });

    test('reads the choices once for brushing reminders and fasting alerts', async () => {
      useAppPreferencesStore.setState({
        ...alertsOnly,
        oralCareRemindersEnabled: true,
        oralCareReminderTimes: ['07:30'],
      });
      mockFetchChoices.mockResolvedValue(fastingOff);

      await triggerManualSync();

      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockStop).toHaveBeenCalledTimes(1);
      // Oral care stays on: only fasting was turned off.
      expect(mockReconcileBrushing).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'on' })
      );
    });

    test('still stops them when the brushing pass fails', async () => {
      useAppPreferencesStore.setState({
        ...alertsOnly,
        oralCareRemindersEnabled: true,
      });
      mockFetchChoices.mockResolvedValue(fastingOff);
      mockReconcileBrushing.mockRejectedValueOnce(new Error('boom'));

      await triggerManualSync();

      expect(mockStop).toHaveBeenCalledTimes(1);
    });
  });

  describe('Symptom nudges and the Symptoms switch (#3487)', () => {
    const mockFetchChoices = jest.mocked(fetchFeatureChoices);
    const mockHasNudge = jest.mocked(hasScheduledSymptomNudges);
    const mockStop = jest.mocked(stopSymptomNudges);
    const mockReconcileBrushing = jest.mocked(reconcileOralCareReminders);
    const symptomsOff = { feature_choices: { mobile: { symptoms: false } } };
    // No medication or brushing reminders and no fasting goal alert: any
    // read of the choices is for the nudges.
    const nudgesOnly = {
      notificationsEnabled: true,
      medicationRemindersEnabled: false,
      oralCareRemindersEnabled: false,
      fastingGoalNotificationsEnabled: false,
    };

    beforeEach(() => {
      __resetAppPreferencesStoreForTests();
      queryClient.clear();
      storage.loadLastSyncedTime.mockResolvedValue(
        new Date('2024-01-15T08:00:00Z').toISOString()
      );
      healthService.loadHealthPreference.mockImplementation((key: string) =>
        Promise.resolve(key === 'isStepsSyncEnabled')
      );
      healthService.getAggregatedStepsByDate.mockResolvedValue([]);
      // A nudge is scheduled for an ongoing episode.
      mockHasNudge.mockResolvedValue(true);
      mockStop.mockResolvedValue(undefined);
    });

    afterEach(() => {
      queryClient.clear();
      mockHasNudge.mockResolvedValue(false);
    });

    test('stops them, clearing those shown, while symptoms is off in the app', async () => {
      useAppPreferencesStore.setState(nudgesOnly);
      mockFetchChoices.mockResolvedValue(symptomsOff);

      await triggerManualSync();

      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockStop).toHaveBeenCalledTimes(1);
      // The preferences are never written.
      expect(useAppPreferencesStore.getState()).toMatchObject(nudgesOnly);
    });

    test('stops them with notifications off in the app too, as scheduling one never asked', async () => {
      useAppPreferencesStore.setState({
        ...nudgesOnly,
        notificationsEnabled: false,
      });
      mockFetchChoices.mockResolvedValue(symptomsOff);

      await triggerManualSync();

      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockStop).toHaveBeenCalledTimes(1);
    });

    test('never brings them back: symptoms on leaves them to the app', async () => {
      useAppPreferencesStore.setState(nudgesOnly);
      mockFetchChoices.mockResolvedValue({ feature_choices: {} });

      await triggerManualSync();

      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockStop).not.toHaveBeenCalled();
    });

    test.each([
      ['the read fails', () => Promise.reject(new Error('offline'))],
      ['the answer is empty', () => Promise.resolve(undefined as never)],
    ])('leaves them as they are when %s', async (_label, answer) => {
      useAppPreferencesStore.setState(nudgesOnly);
      mockFetchChoices.mockImplementation(answer);

      await triggerManualSync();

      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockStop).not.toHaveBeenCalled();
    });

    test('does not read the choices for them when no nudge is scheduled', async () => {
      useAppPreferencesStore.setState(nudgesOnly);
      mockHasNudge.mockResolvedValue(false);
      mockFetchChoices.mockResolvedValue(symptomsOff);

      await triggerManualSync();

      expect(mockHasNudge).toHaveBeenCalled();
      expect(mockFetchChoices).not.toHaveBeenCalled();
      expect(mockStop).not.toHaveBeenCalled();
    });

    test('leaves them to the app when it learned otherwise while the choices were read', async () => {
      useAppPreferencesStore.setState(nudgesOnly);
      mockFetchChoices.mockImplementation(async () => {
        jest.setSystemTime(Date.now() + 1_000);
        queryClient.setQueryData(featureChoicesQueryKey, {
          feature_choices: {},
        });
        return symptomsOff;
      });

      await triggerManualSync();

      // Read for the nudges, but the app's newer read wins.
      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockStop).not.toHaveBeenCalled();
    });

    test('leaves them to the app when the account changes while the choices are read', async () => {
      useAppPreferencesStore.setState(nudgesOnly);
      mockFetchChoices.mockImplementation(async () => {
        // The person signs in to another account meanwhile.
        bumpAccountGeneration();
        return symptomsOff;
      });

      await triggerManualSync();

      // Read for the nudges, but for the account signed in before.
      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockStop).not.toHaveBeenCalled();
    });

    test('reads the choices once for brushing reminders and symptom nudges', async () => {
      useAppPreferencesStore.setState({
        ...nudgesOnly,
        oralCareRemindersEnabled: true,
        oralCareReminderTimes: ['07:30'],
      });
      mockFetchChoices.mockResolvedValue(symptomsOff);

      await triggerManualSync();

      expect(mockFetchChoices).toHaveBeenCalledTimes(1);
      expect(mockStop).toHaveBeenCalledTimes(1);
      // Oral care stays on: only symptoms was turned off.
      expect(mockReconcileBrushing).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'on' })
      );
    });

    test('still stops them when the brushing pass fails', async () => {
      useAppPreferencesStore.setState({
        ...nudgesOnly,
        oralCareRemindersEnabled: true,
      });
      mockFetchChoices.mockResolvedValue(symptomsOff);
      mockReconcileBrushing.mockRejectedValueOnce(new Error('boom'));

      await triggerManualSync();

      expect(mockStop).toHaveBeenCalledTimes(1);
    });
  });

  describe('Coach notifications in background sync', () => {
    const mockFetchChoices = jest.mocked(fetchFeatureChoices);
    const mockNotifyCoaches = jest.mocked(notifyNewCoachMessages);
    const mockCancelCoaches = jest.mocked(cancelCoachNotifications);
    const mockIdentityVersion = jest.mocked(coachIdentityReadyVersion);
    const mockWaitForIdentity = jest.mocked(waitForCoachIdentityReady);
    const mockCurrentServerId = jest.mocked(currentServerId);

    beforeEach(() => {
      __resetAppPreferencesStoreForTests();
      queryClient.clear();
      mockCurrentServerId.mockResolvedValue('server-1');
      mockIdentityVersion.mockReturnValue(3);
      mockWaitForIdentity.mockResolvedValue(undefined);
      healthService.loadHealthPreference.mockResolvedValue(false);
    });

    afterEach(() => {
      mockCurrentServerId.mockResolvedValue(null);
    });

    test('runs after i18n init and shares feature choices even when no health metrics are enabled', async () => {
      const order: string[] = [];
      const ensureSpy = jest
        .spyOn(i18nModule, 'ensureI18nInitialized')
        .mockImplementation(async () => {
          order.push('i18n');
        });
      mockNotifyCoaches.mockImplementationOnce(async () => {
        order.push('coaches');
        return 1;
      });
      const choices = { feature_choices: { mobile: { aiCoaches: true } } };
      mockFetchChoices.mockResolvedValue(choices);
      useAppPreferencesStore.setState({
        notificationsEnabled: true,
        coachNotificationsEnabled: true,
        medicationRemindersEnabled: false,
        oralCareRemindersEnabled: true,
      });

      try {
        const expectedGeneration = accountGeneration();
        await triggerManualSync();

        expect(mockWaitForIdentity).toHaveBeenCalledTimes(1);
        expect(mockFetchChoices).toHaveBeenCalledTimes(1);
        expect(mockNotifyCoaches).toHaveBeenCalledWith({
          featureChoices: choices,
          expectedAccountGeneration: expectedGeneration,
          expectedServerId: 'server-1',
          expectedIdentityReadyVersion: 3,
        });
        expect(order).toEqual(['i18n', 'coaches']);
      } finally {
        ensureSpy.mockRestore();
      }
    });

    test('cancels coach notifications without fetching choices when coach notifications are off', async () => {
      useAppPreferencesStore.setState({
        notificationsEnabled: true,
        coachNotificationsEnabled: false,
        medicationRemindersEnabled: false,
        oralCareRemindersEnabled: false,
      });

      await triggerManualSync();

      expect(mockCancelCoaches).toHaveBeenCalledTimes(1);
      expect(mockNotifyCoaches).not.toHaveBeenCalled();
      expect(mockFetchChoices).not.toHaveBeenCalled();
    });

    test('skips forwarding shared choices when the account changes or newer choices arrive during the run', async () => {
      useAppPreferencesStore.setState({
        notificationsEnabled: true,
        coachNotificationsEnabled: true,
        medicationRemindersEnabled: false,
        oralCareRemindersEnabled: false,
      });
      mockFetchChoices.mockImplementationOnce(async () => {
        bumpAccountGeneration();
        return { feature_choices: { mobile: { aiCoaches: false } } };
      });

      await triggerManualSync();
      expect(mockNotifyCoaches).not.toHaveBeenCalled();

      mockFetchChoices.mockImplementationOnce(async () => {
        jest.setSystemTime(Date.now() + 1_000);
        queryClient.setQueryData(featureChoicesQueryKey, {
          feature_choices: { mobile: { aiCoaches: true } },
        });
        return { feature_choices: { mobile: { aiCoaches: false } } };
      });

      await triggerManualSync();
      expect(mockNotifyCoaches).not.toHaveBeenCalled();
    });

    test('cancels scheduled coach notifications when newer foreground choices turn aiCoaches off', async () => {
      useAppPreferencesStore.setState({
        notificationsEnabled: true,
        coachNotificationsEnabled: true,
        medicationRemindersEnabled: false,
        oralCareRemindersEnabled: false,
      });
      mockFetchChoices.mockImplementationOnce(async () => {
        jest.setSystemTime(Date.now() + 1_000);
        queryClient.setQueryData(featureChoicesQueryKey, {
          feature_choices: { mobile: { aiCoaches: false } },
        });
        return { feature_choices: { mobile: { aiCoaches: true } } };
      });

      const expectedGeneration = accountGeneration();
      await triggerManualSync();

      expect(mockNotifyCoaches).not.toHaveBeenCalled();
      expect(mockCancelCoaches).toHaveBeenCalledWith(
        'server-1',
        expectedGeneration
      );
    });
  });
});
