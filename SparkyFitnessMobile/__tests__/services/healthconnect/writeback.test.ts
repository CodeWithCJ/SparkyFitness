import { verifyConsentRetry } from '../../helpers/verifyConsentRetry';
import { addDays } from '../../../src/utils/dateUtils';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  insertRecords,
  readRecords,
  deleteRecordsByUuids,
  deleteRecordsByTimeRange,
  getGrantedPermissions,
} from 'react-native-health-connect';
import { addLog } from '../../../src/services/LogService';
import { fetchDailySummary } from '../../../src/services/api/dailySummaryApi';
import { fetchRunEstimates } from '../../../src/services/api/reportsApi';
import {
  fetchMeasurementsRange,
  fetchWaterIntakeLog,
} from '../../../src/services/api/measurementsApi';
import {
  loadHealthPreference,
  saveHealthPreference,
} from '../../../src/services/healthconnect/preferences';
// Jest resolves './writeback' to the iOS no-op stub by default; require the .ts
// explicitly to test the real Android implementation (see SparkyFitnessMobile CLAUDE.md).
const {
  writebackPhase,
  runWriteback,
  removeWrittenData,
} = require('../../../src/services/healthconnect/writeback.ts');

jest.mock('react-native-health-connect', () => ({
  insertRecords: jest.fn().mockResolvedValue([]),
  deleteRecordsByUuids: jest.fn().mockResolvedValue(undefined),
  deleteRecordsByTimeRange: jest.fn().mockResolvedValue(undefined),
  getGrantedPermissions: jest.fn(),
  readRecords: jest.fn().mockResolvedValue({ records: [] }),
  RecordingMethod: { RECORDING_METHOD_MANUAL_ENTRY: 3 },
  Vo2MaxMeasurementMethod: { OTHER: 0 },
}));
jest.mock('../../../src/services/api/reportsApi', () => ({
  fetchRunEstimates: jest.fn(),
}));
jest.mock('../../../src/services/api/dailySummaryApi', () => ({
  fetchDailySummary: jest.fn(),
}));
jest.mock('../../../src/services/api/measurementsApi', () => ({
  fetchWaterIntakeLog: jest.fn(),
  fetchMeasurementsRange: jest.fn(),
}));
jest.mock('../../../src/utils/loggedMealCollapse', () => ({
  resolveCollapsedFoodEntries: jest.fn((_date: string, entries: unknown) =>
    Promise.resolve(entries)
  ),
}));
jest.mock('../../../src/services/healthconnect/preferences', () => ({
  loadHealthPreference: jest.fn(),
  saveHealthPreference: jest.fn(),
  HEALTH_PREFERENCE_PREFIX: '@HealthConnect',
}));
jest.mock('../../../src/services/healthconnect/index', () => ({
  isQuotaExceededError: jest.fn(() => false),
}));
jest.mock('../../../src/services/storage', () => ({
  loadLastWritebackTime: jest.fn().mockResolvedValue(null),
  saveLastWritebackTime: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../../src/services/LogService', () => ({ addLog: jest.fn() }));

const mockInsert = insertRecords as jest.Mock;
const mockDelete = deleteRecordsByUuids as jest.Mock;
const mockDeleteByRange = deleteRecordsByTimeRange as jest.Mock;
const mockGranted = getGrantedPermissions as jest.Mock;
const mockSummary = fetchDailySummary as jest.Mock;
const mockWaterLog = fetchWaterIntakeLog as jest.Mock;
const mockLoadPref = loadHealthPreference as jest.Mock;
const mockSavePref = saveHealthPreference as jest.Mock;

const foodEntry = {
  id: 'fe1',
  meal_type: 'breakfast',
  quantity: 1,
  unit: 'serving',
  entry_date: '2026-06-01',
  serving_size: 1,
  food_name: 'Eggs',
  calories: 150,
  protein: 12,
};

// Stateful preference store so saveHealthPreference writes are visible to a later
// loadHealthPreference — this is what lets us verify the delete-previous behaviour.
let mockScope = '';
let store: Record<string, unknown> = {};
const prefs = (initial: Record<string, unknown>) => {
  store = { ...initial };
  mockLoadPref.mockImplementation((key: string) =>
    Promise.resolve(key in store ? store[key] : null)
  );
  mockSavePref.mockImplementation((key: string, value: unknown) => {
    store[key] = value;
    return Promise.resolve();
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  store = {};
  mockGranted.mockResolvedValue([
    { recordType: 'Nutrition', accessType: 'write' },
    { recordType: 'Hydration', accessType: 'write' },
  ]);
  mockSummary.mockResolvedValue({ foodEntries: [foodEntry], waterIntake: 500 });
  mockWaterLog.mockResolvedValue([]);
});

// One manually-logged drink at a real timestamp (#1939) — the default shape
// a hydration test builds on top of.
const manualLogEntry = (
  waterMl = 500,
  loggedAt = '2026-06-01T09:00:00.000Z'
) => ({
  id: 'log-1',
  user_id: 'user-1',
  entry_date: '2026-06-01',
  water_ml: waterMl,
  container_id: null,
  container_name: null,
  source: 'manual',
  created_at: loggedAt,
  logged_at: loggedAt,
});

describe('writebackPhase', () => {
  it('does nothing when both metrics are disabled', async () => {
    prefs({
      writebackNutritionEnabled: false,
      writebackHydrationEnabled: false,
    });
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('writes nutrition records when enabled and permission granted', async () => {
    prefs({ writebackNutritionEnabled: true });
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).toHaveBeenCalledTimes(1);
    const records = mockInsert.mock.calls[0][0];
    expect(records).toHaveLength(1);
    expect(records[0].recordType).toBe('Nutrition');
    // clientRecordId is version-suffixed (fresh per run) but stable in shape.
    expect(records[0].metadata.clientRecordId).toMatch(
      /^sparky-nutrition-fe1-\d+$/
    );
  });

  it('writes the check-in weight (#2465) without loading the daily summary', async () => {
    prefs({ writebackWeightEnabled: true });
    mockGranted.mockResolvedValue([
      { recordType: 'Weight', accessType: 'write' },
    ]);
    (fetchMeasurementsRange as jest.Mock).mockResolvedValue([
      {
        id: 'c1',
        user_id: 'u1',
        entry_date: '2026-06-01',
        weight: 80.4,
        updated_at: '2026-06-01T08:00:00Z',
      },
    ]);
    await writebackPhase(['2026-06-01', '2026-06-02']);
    expect(fetchMeasurementsRange).toHaveBeenCalledWith(
      '2026-06-01',
      '2026-06-02'
    );
    expect(mockSummary).not.toHaveBeenCalled();
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(mockInsert.mock.calls[0][0][0]).toMatchObject({
      recordType: 'Weight',
      weight: { value: 80.4, unit: 'kilograms' },
    });
  });

  it('skips a metric when its write permission is not granted', async () => {
    prefs({ writebackNutritionEnabled: true });
    mockGranted.mockResolvedValue([]); // nothing granted
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('skips entries imported from a provider (source set)', async () => {
    prefs({ writebackNutritionEnabled: true });
    mockSummary.mockResolvedValue({
      foodEntries: [{ ...foodEntry, source: 'health_connect' }],
      waterIntake: 0,
    });
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).not.toHaveBeenCalled(); // nothing originated in Sparky
  });

  it("deletes the previous run's records before inserting", async () => {
    prefs({
      writebackNutritionEnabled: true,
      'writebackNutritionIds:2026-06-01': [
        'sparky-nutrition-fe1-1',
        'sparky-nutrition-gone-1',
      ],
    });
    await writebackPhase(['2026-06-01']);
    expect(mockDelete).toHaveBeenCalledWith(
      'Nutrition',
      [],
      ['sparky-nutrition-fe1-1', 'sparky-nutrition-gone-1']
    );
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });

  it('holds the cursor but still exports hydration when the retry index is unreadable', async () => {
    prefs({ writebackHydrationEnabled: true, writebackWeightEnabled: true });
    mockGranted.mockResolvedValue([
      { recordType: 'Weight', accessType: 'write' },
      { recordType: 'Hydration', accessType: 'write' },
    ]);
    (fetchMeasurementsRange as jest.Mock).mockResolvedValue([]);
    mockSummary.mockResolvedValue({ foodEntries: [], waterIntake: 500 });
    mockWaterLog.mockResolvedValue([manualLogEntry(500)]);
    jest
      .mocked(AsyncStorage.getAllKeys)
      .mockRejectedValueOnce(new Error('unavailable'));
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(false);
    expect(mockInsert.mock.calls.map((c) => c[0][0].recordType)).toEqual([
      'Hydration',
    ]);
  });

  it('writes one Hydration record per manually-logged drink at its real timestamp (#1939)', async () => {
    prefs({ writebackHydrationEnabled: true });
    mockSummary.mockResolvedValue({ foodEntries: [], waterIntake: 500 });
    mockWaterLog.mockResolvedValue([manualLogEntry(500)]);
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).toHaveBeenCalledTimes(1);
    const record = mockInsert.mock.calls[0][0][0];
    expect(record.recordType).toBe('Hydration');
    expect(record.volume).toEqual({ value: 500, unit: 'milliliters' });
  });

  it('writes one record per ledger row and never re-exports a provider-synced row', async () => {
    prefs({ writebackHydrationEnabled: true });
    mockSummary.mockResolvedValue({ foodEntries: [], waterIntake: 750 });
    mockWaterLog.mockResolvedValue([
      manualLogEntry(500, '2026-06-01T09:00:00.000Z'),
      { ...manualLogEntry(250, '2026-06-01T15:00:00.000Z'), id: 'log-2' },
      {
        ...manualLogEntry(1000, '2026-06-01T08:00:00.000Z'),
        id: 'log-3',
        source: 'health_connect', // imported -- must not be re-exported
      },
    ]);
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).toHaveBeenCalledTimes(1);
    const records = mockInsert.mock.calls[0][0];
    expect(records).toHaveLength(2);
    expect(
      records.map((r: { volume: { value: number } }) => r.volume.value)
    ).toEqual(expect.arrayContaining([500, 250]));
  });

  it('folds food-derived water into one synthetic noon-anchored record (#1557, #1629)', async () => {
    prefs({ writebackHydrationEnabled: true });
    mockSummary.mockResolvedValue({
      foodEntries: [],
      waterIntake: 300,
      waterIntakeBreakdown: {
        water_ml: 300,
        manual_ml: 0,
        ledger_ml: 0,
        food_ml: 300,
      },
    });
    mockWaterLog.mockResolvedValue([]);
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).toHaveBeenCalledTimes(1);
    const records = mockInsert.mock.calls[0][0];
    expect(records).toHaveLength(1);
    expect(records[0].volume).toEqual({ value: 300, unit: 'milliliters' });
  });

  it('writes water and deletes the day record when there is nothing left to write', async () => {
    prefs({
      writebackHydrationEnabled: true,
      'writebackHydrationIds:2026-06-01': ['sparky-water-2026-06-01-1'],
    });
    mockSummary.mockResolvedValue({ foodEntries: [], waterIntake: 0 });
    mockWaterLog.mockResolvedValue([]);
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).not.toHaveBeenCalled(); // nothing to write
    expect(mockDelete).toHaveBeenCalledWith(
      'Hydration',
      [],
      ['sparky-water-2026-06-01-1']
    );
  });

  // Regression: a pre-noon run used to store the empty signature, making every
  // later run that day report "unchanged — skipped" regardless of the total.
  // Real ledger rows carry a concrete logged_at and never defer; only the
  // synthetic food-water remainder still anchors to noon and can defer.
  it('defers only the food-water remainder without storing a signature while the noon anchor is in the future', async () => {
    const d = new Date();
    d.setDate(d.getDate() + 1); // local tomorrow: noon anchor guaranteed future
    const tomorrow = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    prefs({ writebackHydrationEnabled: true });
    mockSummary.mockResolvedValue({
      foodEntries: [],
      waterIntake: 750,
      waterIntakeBreakdown: {
        water_ml: 750,
        manual_ml: 0,
        ledger_ml: 0,
        food_ml: 750,
      },
    });
    mockWaterLog.mockResolvedValue([]);
    await writebackPhase([tomorrow]);

    expect(mockInsert).not.toHaveBeenCalled();
    expect(store[`writebackHydrationSig:${tomorrow}`]).toBeUndefined();
  });

  it('makes no Health Connect writes on an unchanged second run', async () => {
    prefs({ writebackNutritionEnabled: true });
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1000);
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).toHaveBeenCalledTimes(1);
    const deletesAfterFirst = mockDelete.mock.calls.length;

    // Version differs (Date.now changed) but the day's content is identical → skip.
    nowSpy.mockReturnValue(2000);
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).toHaveBeenCalledTimes(1); // no new insert
    expect(mockDelete.mock.calls.length).toBe(deletesAfterFirst); // no new delete
    nowSpy.mockRestore();
  });

  it("rewrites when the day's data changed", async () => {
    prefs({ writebackNutritionEnabled: true });
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).toHaveBeenCalledTimes(1);

    // Diary changed (different calories) → different signature → re-write.
    mockSummary.mockResolvedValue({
      foodEntries: [{ ...foodEntry, calories: 999 }],
      waterIntake: 500,
    });
    await writebackPhase(['2026-06-01']);
    expect(mockInsert).toHaveBeenCalledTimes(2);
  });

  it('returns false (does not throw) on a Health Connect quota error', async () => {
    prefs({ writebackNutritionEnabled: true });
    mockInsert.mockRejectedValueOnce(new Error('quota'));
    const { isQuotaExceededError } = jest.requireMock(
      '../../../src/services/healthconnect/index'
    );
    (isQuotaExceededError as jest.Mock).mockReturnValueOnce(true);
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(false);
  });
});

describe('runWriteback (cursor)', () => {
  const { loadLastWritebackTime, saveLastWritebackTime } = jest.requireMock(
    '../../../src/services/storage'
  );
  const mockSaveCursor = saveLastWritebackTime as jest.Mock;
  const warnings = () =>
    jest
      .mocked(addLog)
      .mock.calls.filter(([, status]) => status === 'WARNING')
      .map(([message]) => message);

  it('retries an untracked day-seven reading once after a final consent read error', async () => {
    const real = jest.requireActual(
      '../../../src/services/healthconnect/preferences'
    );
    mockGranted.mockResolvedValue([
      { recordType: 'Weight', accessType: 'write' },
    ]);
    mockInsert.mockResolvedValue(['weight-id']);
    try {
      await verifyConsentRetry(
        runWriteback,
        real,
        mockLoadPref,
        mockSavePref,
        fetchMeasurementsRange as jest.Mock,
        loadLastWritebackTime,
        mockSaveCursor,
        mockInsert
      );
    } finally {
      prefs({});
    }
  });
  it.each(['known empty', 'untracked'])(
    'retries a day-seven arrival exactly once after a failed duplicate check (%s)',
    async (baseline) => {
      const real = jest.requireActual<
        typeof import('../../../src/services/healthconnect/preferences')
      >('../../../src/services/healthconnect/preferences');
      const previous = AppState.currentState;
      AppState.currentState = 'active';
      jest.useFakeTimers({ now: new Date(2026, 11, 27, 14) });
      mockScope = 'wb:owner:';
      try {
        await AsyncStorage.clear();
        mockLoadPref.mockImplementation(real.loadHealthPreference);
        mockSavePref.mockImplementation(real.saveHealthPreference);
        mockGranted.mockResolvedValue([
          { recordType: 'Weight', accessType: 'read' },
          { recordType: 'Weight', accessType: 'write' },
        ]);
        await real.saveHealthPreference(
          mockScope + 'writebackWeightEnabled',
          true
        );
        const day = '2026-12-20';
        const signature = mockScope + 'writebackBodyWeightSig:' + day;
        if (baseline === 'known empty') {
          // The planner normally reserves a known arrival before the writer
          // runs. Simulate that one lookup failing while individual keys work.
          await real.saveHealthPreference(signature, 'none');
          jest
            .mocked(AsyncStorage.getAllKeys)
            .mockRejectedValueOnce(new Error('index unavailable'));
        }
        loadLastWritebackTime.mockResolvedValue(
          new Date(2026, 11, 21, 14).toISOString()
        );
        const range = fetchMeasurementsRange as jest.Mock;
        range.mockImplementation(async (start: string) =>
          start === day ? [{ entry_date: day, weight: 82.47 }] : []
        );
        jest
          .mocked(readRecords)
          .mockRejectedValueOnce(new Error('read failed'));
        mockInsert.mockResolvedValue(['weight-id']);
        await runWriteback();
        expect(readRecords).toHaveBeenCalledTimes(1);
        expect(mockInsert).not.toHaveBeenCalled();
        expect(mockSaveCursor).not.toHaveBeenCalled();
        expect(await real.loadHealthPreference(signature)).toBe('');

        // Holding the cursor alone cannot reach this day after midnight.
        jest.setSystemTime(new Date(2026, 11, 28, 14));
        await runWriteback();
        await runWriteback();
        expect(readRecords).toHaveBeenCalledTimes(2);
        expect(range).toHaveBeenCalledWith(day, day);
        expect(mockInsert).toHaveBeenCalledTimes(1);
        expect(mockInsert.mock.calls[0][0][0].weight.value).toBe(82.47);
      } finally {
        AppState.currentState = previous;
        mockScope = '';
        jest.useRealTimers();
        await AsyncStorage.clear();
        prefs({});
        loadLastWritebackTime.mockResolvedValue(null);
      }
    }
  );

  it.each([21, 27])(
    'reserves day-seven arrivals before a quota stop with last sync Dec %i',
    async (lastSync) => {
      const real = jest.requireActual(
        '../../../src/services/healthconnect/preferences'
      );
      jest.useFakeTimers({ now: new Date(2026, 11, lastSync, 14) });
      mockScope = 'wb:owner:';
      try {
        await AsyncStorage.clear();
        mockLoadPref.mockImplementation(real.loadHealthPreference);
        mockSavePref.mockImplementation(real.saveHealthPreference);
        mockGranted.mockResolvedValue([
          { recordType: 'BodyFat', accessType: 'write' },
          { recordType: 'Weight', accessType: 'write' },
        ]);
        await real.saveHealthPreference(
          mockScope + 'writebackWeightEnabled',
          true
        );
        await real.saveHealthPreference(
          mockScope + 'writebackBodyFatEnabled',
          true
        );
        const range = fetchMeasurementsRange as jest.Mock;
        const late = '2026-12-20';
        const now = '2026-12-27';
        const previous = loadLastWritebackTime;
        previous.mockResolvedValue(new Date().toISOString());
        range.mockResolvedValue([]);
        mockInsert.mockResolvedValue(['mock-id']);
        await runWriteback();
        // With a six-day gap, day seven is part of the ordinary pass.
        // Weight exhausts the quota before BodyFat can run in either case.
        jest.setSystemTime(new Date(2026, 11, 27, 14));
        const sig = mockScope + 'writebackBodyBodyFatSig:' + late;
        expect(await real.loadHealthPreference(sig)).toBe('none');
        range.mockResolvedValue([
          { entry_date: late, weight: 82.47, body_fat_percentage: 21 },
          { entry_date: now, weight: 87 },
        ]);

        mockInsert.mockRejectedValueOnce(new Error('quota'));
        jest
          .requireMock('../../../src/services/healthconnect/index')
          .isQuotaExceededError.mockReturnValueOnce(true);
        await runWriteback();
        expect(mockInsert.mock.calls[0][0][0].weight.value).toBe(
          lastSync === 21 ? 82.47 : 87
        );
        expect(await real.loadHealthPreference(sig)).toBe('');
        jest.setSystemTime(new Date(2026, 11, 28, 14));
        range.mockImplementation(async (start: string) =>
          start === late
            ? [{ entry_date: late, weight: 82.47, body_fat_percentage: 21 }]
            : [{ entry_date: now, weight: 87 }]
        );
        await runWriteback();
        expect(
          mockInsert.mock.calls.filter((c) => c[0][0].recordType === 'BodyFat')
        ).toHaveLength(1);
        expect(
          mockInsert.mock.calls
            .slice(1)
            .some((c) => c[0][0].weight?.value === 82.47)
        ).toBe(true);
      } finally {
        mockScope = '';
        jest.useRealTimers();
        await AsyncStorage.clear();
        prefs({});
        loadLastWritebackTime.mockResolvedValue(null);
      }
    }
  );
  it.each([24, 27])(
    'respects opt-out during discovery with last sync Dec %i',
    async (lastSync) => {
      const real = jest.requireActual(
        '../../../src/services/healthconnect/preferences'
      );
      const { resetEmptyBodyDays } = jest.requireActual(
        '../../../src/services/shared/writebackAccount'
      );
      jest.useFakeTimers({ now: new Date(2026, 11, lastSync, 14) });
      mockScope = 'wb:owner:';
      try {
        await AsyncStorage.clear();
        mockLoadPref.mockImplementation(real.loadHealthPreference);
        mockSavePref.mockImplementation(real.saveHealthPreference);
        mockGranted.mockResolvedValue([
          { recordType: 'Weight', accessType: 'read' },
          { recordType: 'Weight', accessType: 'write' },
        ]);
        const enabled = mockScope + 'writebackWeightEnabled';
        await real.saveHealthPreference(enabled, true);
        const range = fetchMeasurementsRange as jest.Mock;
        const late = '2026-12-23';
        loadLastWritebackTime.mockResolvedValue(new Date().toISOString());
        range.mockResolvedValue([]);
        mockInsert.mockResolvedValue(['mock-id']);
        await runWriteback();
        jest.setSystemTime(new Date(2026, 11, 27, 14));
        const sig = mockScope + 'writebackBodyWeightSig:' + late;
        expect(await real.loadHealthPreference(sig)).toBe('none');
        range.mockImplementationOnce(async () => {
          await real.saveHealthPreference(enabled, false);
          return [{ entry_date: late, weight: 82.47 }];
        });
        await runWriteback();
        expect(await real.loadHealthPreference(sig)).toBe('none');
        expect(mockInsert).not.toHaveBeenCalled();
        loadLastWritebackTime.mockResolvedValue(new Date().toISOString());
        range.mockResolvedValue([{ entry_date: late, weight: 79.83 }]);
        await resetEmptyBodyDays(
          { check: () => {}, key: (k: string) => mockScope + k },
          '@HealthConnect',
          'weight'
        );
        await real.saveHealthPreference(enabled, true);
        await runWriteback();
        expect(mockInsert).not.toHaveBeenCalled();
      } finally {
        mockScope = '';
        jest.useRealTimers();
        await AsyncStorage.clear();
        prefs({});
        loadLastWritebackTime.mockResolvedValue(null);
      }
    }
  );
  it('advances the cursor after a completed run', async () => {
    prefs({ writebackNutritionEnabled: true });
    await runWriteback();
    expect(mockSaveCursor).toHaveBeenCalled();
  });

  it('holds the cursor on a failed retry preference read and still attempts the next day', async () => {
    await AsyncStorage.clear();
    const days = ['2021-05-01', '2021-05-02'];
    for (const day of days) {
      await AsyncStorage.setItem(
        '@HealthConnect:writebackBodyWeightSig:' + day,
        JSON.stringify('')
      );
    }
    prefs({ writebackWeightEnabled: true });
    mockGranted.mockResolvedValue([
      { recordType: 'Weight', accessType: 'write' },
    ]);
    let reads = 0;
    mockLoadPref.mockImplementation(async (key: string, mode?: string) => {
      // The ordinary days are already up to date, so the second permission
      // read belongs to the first recovery day, not a new ordinary write.
      if (
        key.startsWith('writebackBodyWeightSig:') &&
        !days.includes(key.slice(-10))
      )
        return 'none';
      if (key === 'writebackWeightEnabled' && ++reads === 2) {
        // Only strict preference reads distinguish a storage error from a missing switch.
        if (mode === 'permission') throw new Error('storage unavailable');
        return null;
      }
      return store[key] ?? null;
    });
    const range = fetchMeasurementsRange as jest.Mock;
    range.mockResolvedValue([]);
    try {
      await runWriteback();
      expect(mockSaveCursor).not.toHaveBeenCalled();
      // Normal window, two recovery days and one final consent check.
      expect(reads).toBe(4);
      expect(
        range.mock.calls.filter(([day]) => days.includes(day))
      ).toHaveLength(1);
      range.mockClear();
      await runWriteback();
      for (const day of days) expect(range).toHaveBeenCalledWith(day, day);
      expect(mockSaveCursor).toHaveBeenCalledTimes(1);
    } finally {
      await AsyncStorage.clear();
    }
  });

  it('keeps the original record when weight is turned off during a historical fetch', async () => {
    const day = '2021-06-01';
    mockScope = 'wb:owner:';
    const sig = mockScope + 'writebackBodyWeightSig:' + day;
    const ids = mockScope + 'writebackBodyWeightIds:' + day;
    const real = jest.requireActual(
      '../../../src/services/healthconnect/preferences'
    );
    await AsyncStorage.clear();
    try {
      mockLoadPref.mockImplementation(real.loadHealthPreference);
      mockSavePref.mockImplementation(real.saveHealthPreference);
      await real.saveHealthPreference(
        mockScope + 'writebackWeightEnabled',
        true
      );
      await real.saveHealthPreference(sig, '');
      await real.saveHealthPreference(ids, ['original']);
      mockGranted.mockResolvedValue([
        { recordType: 'Weight', accessType: 'write' },
      ]);
      (fetchMeasurementsRange as jest.Mock).mockImplementation(
        async (start: string) => {
          if (start !== day) return [];
          // The recovery worker already loaded the switch before this request.
          await real.saveHealthPreference(
            mockScope + 'writebackWeightEnabled',
            false
          );
          return [{ entry_date: day, weight: 81 }];
        }
      );
      await runWriteback();
      expect(fetchMeasurementsRange).toHaveBeenCalledWith(day, day);
      expect(mockDelete).not.toHaveBeenCalled();
      expect(mockInsert).not.toHaveBeenCalled();
      expect(await real.loadHealthPreference(sig)).toBe('');
      expect(await real.loadHealthPreference(ids)).toEqual(['original']);
      expect(mockSaveCursor).toHaveBeenCalledTimes(1);
    } finally {
      await AsyncStorage.clear();
      mockScope = '';
      prefs({});
    }
  });

  it('keeps old weight pending without history access, then checks other apps before replacing it', async () => {
    const previous = AppState.currentState;
    const day = '2021-06-01';
    mockScope = 'wb:owner:';
    const sig = mockScope + 'writebackBodyWeightSig:' + day;
    const ids = mockScope + 'writebackBodyWeightIds:' + day;
    const real = jest.requireActual(
      '../../../src/services/healthconnect/preferences'
    );
    const grants = [
      { recordType: 'Weight', accessType: 'write' },
      { recordType: 'Weight', accessType: 'read' },
    ];
    await AsyncStorage.clear();
    try {
      AppState.currentState = 'active';
      mockLoadPref.mockImplementation(real.loadHealthPreference);
      mockSavePref.mockImplementation(real.saveHealthPreference);
      await real.saveHealthPreference(
        mockScope + 'writebackWeightEnabled',
        true
      );
      await real.saveHealthPreference(sig, '');
      await real.saveHealthPreference(ids, ['original']);
      mockGranted.mockResolvedValue(grants);
      (fetchMeasurementsRange as jest.Mock).mockImplementation(
        async (start: string) =>
          start === day ? [{ entry_date: day, weight: 81 }] : []
      );
      await runWriteback();
      expect(readRecords).not.toHaveBeenCalled();
      expect(mockDelete).not.toHaveBeenCalled();
      expect(mockInsert).not.toHaveBeenCalled();
      expect(await real.loadHealthPreference(sig)).toBe('');
      expect(await real.loadHealthPreference(ids)).toEqual(['original']);
      expect(mockSaveCursor).toHaveBeenCalledTimes(1);
      expect(warnings()).toEqual([
        expect.stringContaining('history access unavailable'),
      ]);

      mockGranted.mockResolvedValue([
        ...grants,
        { recordType: 'ReadHealthDataHistory', accessType: 'read' },
      ]);
      (readRecords as jest.Mock).mockResolvedValueOnce({
        records: [
          {
            time: day + 'T12:00:00Z',
            zoneOffset: { totalSeconds: 0 },
            weight: { inKilograms: 81 },
            metadata: { dataOrigin: 'other.app' },
          },
        ],
      });
      await runWriteback();
      expect(readRecords).toHaveBeenCalledTimes(1);
      expect(mockDelete).toHaveBeenCalledWith('Weight', [], ['original']);
      expect(mockInsert).not.toHaveBeenCalled();
      expect(await real.loadHealthPreference(sig)).toBeTruthy();
      expect(mockSaveCursor).toHaveBeenCalledTimes(2);
    } finally {
      AppState.currentState = previous;
      await AsyncStorage.clear();
      mockScope = '';
      prefs({});
    }
  });

  it('retries an interrupted weight replacement outside the capped window without replaying the diary', async () => {
    await AsyncStorage.clear();
    const day = '2021-06-01';
    const key = `@HealthConnect:writebackBodyWeightSig:${day}`;
    prefs({ writebackWeightEnabled: true, writebackNutritionEnabled: true });
    mockGranted.mockResolvedValue([
      { recordType: 'Weight', accessType: 'write' },
      { recordType: 'Nutrition', accessType: 'write' },
    ]);
    const range = fetchMeasurementsRange as jest.Mock;
    range.mockImplementation(async (start: string) =>
      start === day ? [{ entry_date: day, weight: 80 }] : []
    );
    await AsyncStorage.setItem(key, JSON.stringify(''));
    await runWriteback();
    expect(range).toHaveBeenCalledWith(day, day);
    expect(fetchDailySummary).not.toHaveBeenCalledWith(day);
    expect(mockSaveCursor).toHaveBeenCalled();
    await AsyncStorage.clear();
  });

  it.each([false, true])(
    'retries the next interrupted day unless quota is exhausted (quota=%s)',
    async (quota) => {
      const dates = ['2021-06-01', '2021-06-02'];
      await AsyncStorage.clear();
      for (const date of dates) {
        await AsyncStorage.setItem(
          `@HealthConnect:writebackBodyWeightSig:${date}`,
          JSON.stringify('')
        );
      }
      prefs({ writebackWeightEnabled: true });
      mockGranted.mockResolvedValue([
        { recordType: 'Weight', accessType: 'write' },
      ]);
      (fetchMeasurementsRange as jest.Mock).mockImplementation(
        async (start: string) =>
          dates.includes(start) ? [{ entry_date: start, weight: 80 }] : []
      );
      const { isQuotaExceededError } = jest.requireMock(
        '../../../src/services/healthconnect/index'
      );
      isQuotaExceededError.mockReturnValueOnce(quota);
      mockInsert.mockRejectedValueOnce(new Error('native failure'));
      try {
        await runWriteback();
        expect(mockInsert).toHaveBeenCalledTimes(quota ? 1 : 2);
        expect(mockSaveCursor).not.toHaveBeenCalled();
      } finally {
        await AsyncStorage.clear();
      }
    }
  );

  it.each([false, true])(
    'holds the cursor on an interrupted permission check and continues unless quota is exhausted (quota=%s)',
    async (quota) => {
      const first = '2021-05-01';
      const second = '2021-05-02';
      const key = (day: string) =>
        '@HealthConnect:writebackBodyWeightSig:' + day;
      await AsyncStorage.clear();
      try {
        for (const day of [first, second])
          await AsyncStorage.setItem(key(day), JSON.stringify(''));
        prefs({ writebackWeightEnabled: true });
        const grant = [{ recordType: 'Weight', accessType: 'write' }];
        mockGranted
          .mockResolvedValue(grant)
          .mockResolvedValueOnce(grant)
          .mockRejectedValueOnce(new Error('lookup failed'));
        const { isQuotaExceededError } = jest.requireMock(
          '../../../src/services/healthconnect/index'
        );
        isQuotaExceededError.mockReturnValueOnce(quota);
        const range = fetchMeasurementsRange as jest.Mock;
        range.mockImplementation(async (start: string) =>
          [first, second].includes(start)
            ? [{ entry_date: start, weight: 80 }]
            : []
        );
        await runWriteback();
        expect(mockSaveCursor).not.toHaveBeenCalled();
        expect(await AsyncStorage.getItem(key(first))).toBe(JSON.stringify(''));
        expect(range).not.toHaveBeenCalledWith(first, first);
        expect(mockInsert).toHaveBeenCalledTimes(quota ? 0 : 1);
        await runWriteback();
        expect(range).toHaveBeenCalledWith(first, first);
        expect(mockSaveCursor).toHaveBeenCalledTimes(1);
      } finally {
        await AsyncStorage.clear();
      }
    }
  );

  it('distinguishes unknown grants from an explicit denial in the normal window', async () => {
    prefs({ writebackWeightEnabled: true });
    mockGranted
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce([]);
    await runWriteback();
    expect(mockSaveCursor).not.toHaveBeenCalled();
    await runWriteback();
    expect(mockSaveCursor).toHaveBeenCalledTimes(1);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it.each([80, 81])(
    'rechecks an older deferred edit at %i kg without replaying a reverted edit',
    async (latest) => {
      const previous = AppState.currentState;
      const day = '2021-06-01';
      const current = '2021-06-12';
      const real = jest.requireActual(
        '../../../src/services/healthconnect/preferences'
      );
      mockScope = 'wb:owner:';
      const signature = mockScope + 'writebackBodyWeightSig:' + day;
      let weight = 80;
      const range = fetchMeasurementsRange as jest.Mock;
      range.mockImplementation(async (start: string) =>
        start === day ? [{ entry_date: day, weight }] : []
      );
      try {
        await AsyncStorage.clear();
        mockLoadPref.mockImplementation(real.loadHealthPreference);
        mockSavePref.mockImplementation(real.saveHealthPreference);
        await real.saveHealthPreference(
          mockScope + 'writebackWeightEnabled',
          true
        );
        mockGranted.mockResolvedValue([
          { recordType: 'Weight', accessType: 'write' },
          { recordType: 'Weight', accessType: 'read' },
          { recordType: 'ReadHealthDataHistory', accessType: 'read' },
        ]);
        AppState.currentState = 'active';
        await expect(writebackPhase([day])).resolves.toBe(true);
        expect(mockInsert).toHaveBeenCalledTimes(1);
        const original = await real.loadHealthPreference(signature);
        weight = 81;
        jest
          .mocked(readRecords)
          .mockRejectedValueOnce(new Error('read failed'));
        await expect(writebackPhase([day])).resolves.toBe(false);
        expect(await real.loadHealthPreference(signature)).not.toBe('');
        expect(mockDelete).not.toHaveBeenCalled();
        expect(mockInsert).toHaveBeenCalledTimes(1);

        // Now outside the rolling window. A restricted background retry must
        // keep the old signature available in case the user undoes the edit.
        AppState.currentState = 'background';
        await expect(writebackPhase([current])).resolves.toBe(false);
        expect(mockDelete).not.toHaveBeenCalled();
        AppState.currentState = 'active';
        weight = latest;
        await expect(writebackPhase([current])).resolves.toBe(true);
        if (latest === 80) {
          expect(await real.loadHealthPreference(signature)).toBe(original);
          expect(mockDelete).not.toHaveBeenCalled();
          expect(mockInsert).toHaveBeenCalledTimes(1);
        } else {
          expect(mockDelete).toHaveBeenCalledTimes(1);
          expect(mockInsert).toHaveBeenCalledTimes(2);
          expect(mockInsert.mock.calls[1][0][0].weight.value).toBe(81);
        }
        range.mockClear();
        await expect(writebackPhase([current])).resolves.toBe(true);
        expect(range).toHaveBeenCalledTimes(1);
        expect(range).toHaveBeenCalledWith(current, current);
      } finally {
        AppState.currentState = previous;
        mockScope = '';
        await AsyncStorage.clear();
        prefs({});
      }
    }
  );

  it('summarizes restricted reads once across the normal window and older retries', async () => {
    const previous = AppState.currentState;
    const current = '2023-06-01';
    const older = ['2021-05-01', '2021-05-02'];
    const real = jest.requireActual(
      '../../../src/services/healthconnect/preferences'
    );
    mockScope = 'wb:owner:';
    const signature = (day: string) =>
      mockScope + 'writebackBodyWeightSig:' + day;
    try {
      await AsyncStorage.clear();
      mockLoadPref.mockImplementation(real.loadHealthPreference);
      mockSavePref.mockImplementation(real.saveHealthPreference);
      await real.saveHealthPreference(
        mockScope + 'writebackWeightEnabled',
        true
      );
      for (const day of older)
        await real.saveHealthPreference(signature(day), '');
      mockGranted.mockResolvedValue([
        { recordType: 'Weight', accessType: 'write' },
        { recordType: 'Weight', accessType: 'read' },
        { recordType: 'ReadHealthDataHistory', accessType: 'read' },
      ]);
      const range = fetchMeasurementsRange as jest.Mock;
      range.mockImplementation(async (day: string) => [
        { entry_date: day, weight: 80 },
      ]);

      AppState.currentState = 'background';
      await expect(writebackPhase([current])).resolves.toBe(false);
      expect(warnings()).toEqual([
        expect.stringContaining('Deferred 3 exports across 3 days'),
      ]);
      expect(warnings()[0]).toContain(
        'Interrupted body exports remain pending'
      );
      expect(mockInsert).not.toHaveBeenCalled();
      expect(mockDelete).not.toHaveBeenCalled();
      // The first reading and the older interrupted writes all need retries.
      for (const day of [current, ...older])
        expect(await real.loadHealthPreference(signature(day))).toBe('');

      AppState.currentState = 'active';
      await expect(writebackPhase([current])).resolves.toBe(true);
      expect(mockInsert).toHaveBeenCalledTimes(3);
      range.mockClear();
      await expect(writebackPhase([current])).resolves.toBe(true);
      expect(range).toHaveBeenCalledTimes(1);
      expect(range).toHaveBeenCalledWith(current, current);
      expect(mockInsert).toHaveBeenCalledTimes(3);
      expect(warnings()).toHaveLength(1);
    } finally {
      AppState.currentState = previous;
      mockScope = '';
      await AsyncStorage.clear();
      prefs({});
    }
  });

  it('recovers a scoped replacement once and retires its marker across three syncs', async () => {
    const day = '2021-06-01';
    const range = fetchMeasurementsRange as jest.Mock;
    const real = jest.requireActual(
      '../../../src/services/healthconnect/preferences'
    );
    mockScope = 'wb:owner:';
    try {
      await AsyncStorage.clear();
      mockLoadPref.mockImplementation(real.loadHealthPreference);
      mockSavePref.mockImplementation(real.saveHealthPreference);
      await real.saveHealthPreference(
        mockScope + 'writebackWeightEnabled',
        true
      );
      mockGranted.mockResolvedValue([
        { recordType: 'Weight', accessType: 'write' },
      ]);
      range.mockImplementation(async (start: string) =>
        start === day ? [{ entry_date: day, weight: 80 }] : []
      );
      mockInsert.mockRejectedValueOnce(new Error('quota'));
      await expect(writebackPhase([day])).resolves.toBe(false);
      await runWriteback();
      expect(mockInsert).toHaveBeenCalledTimes(2);
      range.mockClear();
      await runWriteback();
      expect(range).not.toHaveBeenCalledWith(day, day);
      expect(mockInsert).toHaveBeenCalledTimes(2);
    } finally {
      mockScope = '';
      await AsyncStorage.clear();
      prefs({});
    }
  });

  it('exports a backdated first arrival once, only for the active account and metric', async () => {
    const real = jest.requireActual(
      '../../../src/services/healthconnect/preferences'
    );
    const day = '2026-12-23';
    const range = fetchMeasurementsRange as jest.Mock;
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(2026, 11, 27, 14) });
    mockScope = 'wb:owner:';
    try {
      await AsyncStorage.clear();
      mockLoadPref.mockImplementation(real.loadHealthPreference);
      mockSavePref.mockImplementation(real.saveHealthPreference);
      mockGranted.mockResolvedValue([
        { recordType: 'Weight', accessType: 'write' },
        { recordType: 'Weight', accessType: 'read' },
        { recordType: 'Height', accessType: 'write' },
      ]);
      await real.saveHealthPreference(
        mockScope + 'writebackWeightEnabled',
        true
      );
      await real.saveHealthPreference(
        mockScope + 'writebackHeightEnabled',
        true
      );
      // The first run sees an existing height, and the weight field is empty.
      range.mockResolvedValue([{ entry_date: day, height: 182, weight: null }]);
      await runWriteback();
      expect(range).toHaveBeenCalledWith('2026-12-20', '2026-12-27');
      expect(mockInsert).not.toHaveBeenCalled();
      expect(mockSaveCursor).toHaveBeenCalledTimes(1);
      loadLastWritebackTime.mockResolvedValue(new Date().toISOString());
      range.mockResolvedValue([
        { entry_date: day, height: 183, weight: 82.47 },
      ]);
      mockScope = 'wb:other:';
      await real.saveHealthPreference(
        mockScope + 'writebackWeightEnabled',
        true
      );
      await runWriteback();
      expect(mockInsert).not.toHaveBeenCalled();
      mockScope = 'wb:owner:';
      await runWriteback();
      expect(mockInsert).toHaveBeenCalledTimes(1);
      expect(mockInsert.mock.calls[0][0][0]).toMatchObject({
        recordType: 'Weight',
        weight: { value: 82.47, unit: 'kilograms' },
        time: new Date(2026, 11, 23, 12).toISOString(),
      });
      await runWriteback();
      expect(mockInsert).toHaveBeenCalledTimes(1);
      expect(readRecords).toHaveBeenCalledTimes(1);
      expect(mockDelete).not.toHaveBeenCalled();
      expect(range).toHaveBeenCalledTimes(4);
      expect(mockSummary).not.toHaveBeenCalled();
      await expect(
        removeWrittenData({ from: day, to: day })
      ).resolves.toMatchObject({ ok: true });
      await runWriteback();
      expect(mockInsert).toHaveBeenCalledTimes(1);
    } finally {
      AppState.currentState = previous;
      loadLastWritebackTime.mockResolvedValue(null);
      mockScope = '';
      jest.useRealTimers();
      await AsyncStorage.clear();
      prefs({});
    }
  });

  it('does not advance the cursor when a native body replacement fails', async () => {
    prefs({ writebackWeightEnabled: true });
    mockGranted.mockResolvedValue([
      { recordType: 'Weight', accessType: 'write' },
      { recordType: 'Nutrition', accessType: 'write' },
    ]);
    (fetchMeasurementsRange as jest.Mock).mockImplementationOnce(
      async (_start: string, end: string) => [
        { entry_date: addDays(end, -1), weight: 80 },
      ]
    );
    mockInsert.mockRejectedValueOnce(new Error('write failed'));
    await runWriteback();
    expect(mockInsert).toHaveBeenCalled();
    expect(mockSaveCursor).not.toHaveBeenCalled();
  });

  it('retries an older day after tracking fails without repeating successful writes', async () => {
    // A June 5 cursor would exclude June 1 from the next rolling window.
    prefs({ writebackNutritionEnabled: true });
    const save = mockSavePref.getMockImplementation()!;
    let fail = true;
    mockSavePref.mockImplementation(async (key: string, value: unknown) => {
      if (fail && key === 'writebackNutritionIds:2026-06-01') {
        fail = false;
        throw new Error('disk full');
      }
      await save(key, value);
    });
    jest.useFakeTimers({ now: new Date(2026, 5, 5, 14) });
    try {
      const last = new Date(2026, 5, 1, 14).toISOString();
      loadLastWritebackTime
        .mockResolvedValueOnce(last)
        .mockResolvedValueOnce(last);
      await runWriteback();
      expect(mockSaveCursor).not.toHaveBeenCalled();
      expect(mockInsert).toHaveBeenCalled();
      expect(store['writebackNutritionSig:2026-06-01']).toBeFalsy();
      expect(store['writebackNutritionSig:2026-06-02']).toBeTruthy();
      mockInsert.mockClear();
      await runWriteback();
      expect(mockInsert).toHaveBeenCalledTimes(1);
      expect(store['writebackNutritionSig:2026-06-01']).toBeTruthy();
      expect(mockSaveCursor).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('holds the cursor when the body check-in read fails, so those dates retry', async () => {
    prefs({ writebackWeightEnabled: true });
    mockGranted.mockResolvedValue([
      { recordType: 'Weight', accessType: 'write' },
    ]);
    (fetchMeasurementsRange as jest.Mock).mockRejectedValue(
      new Error('offline')
    );
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(false);
    await runWriteback();
    expect(mockSaveCursor).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('keeps the cursor when permissions cannot be verified', async () => {
    prefs({ writebackWeightEnabled: true });
    mockGranted.mockRejectedValueOnce(new Error('Unavailable'));
    await runWriteback();
    expect(mockSaveCursor).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(warnings()).toEqual([
      expect.stringContaining('Could not verify Health Connect permissions'),
    ]);
    expect(warnings()[0]).toContain('within the sync window');
  });

  it('warns once per run across dates and metrics, keeping individual deferrals at debug', async () => {
    const previous = AppState.currentState;
    AppState.currentState = 'background';
    try {
      prefs({ writebackWeightEnabled: true, writebackBodyFatEnabled: true });
      const grants = ['Weight', 'BodyFat'].flatMap((recordType) => [
        { recordType, accessType: 'read' },
        { recordType, accessType: 'write' },
      ]);
      mockGranted.mockResolvedValue(grants);
      const dates = ['2026-06-01', '2026-06-02'];
      (fetchMeasurementsRange as jest.Mock).mockResolvedValue([
        { entry_date: dates[0], weight: 80, body_fat_percentage: 20 },
        { entry_date: dates[1], weight: 81 },
      ]);
      await expect(writebackPhase(dates)).resolves.toBe(false);
      expect(warnings()).toEqual([
        expect.stringContaining('Deferred 3 exports across 2 days'),
      ]);
      expect(warnings()[0]).toContain('background access unavailable');
      expect(warnings()[0]).toContain('within the sync window');
      expect(addLog).toHaveBeenCalledWith(
        expect.stringContaining('Deferred Weight for 2026-06-02'),
        'DEBUG'
      );
      expect(mockInsert).not.toHaveBeenCalled();

      mockGranted.mockResolvedValue([
        ...grants,
        { recordType: 'BackgroundAccessPermission', accessType: 'read' },
      ]);
      await expect(writebackPhase(dates)).resolves.toBe(true);
      expect(warnings()).toHaveLength(1);
      expect(mockInsert).toHaveBeenCalledTimes(3);
    } finally {
      AppState.currentState = previous;
    }
  });

  it.each(['native read', 'permission recheck'])(
    'warns on a failed %s and retains the cursor without writing',
    async (operation) => {
      const previous = AppState.currentState;
      AppState.currentState = 'active';
      try {
        prefs({ writebackWeightEnabled: true });
        mockGranted.mockResolvedValueOnce([
          { recordType: 'Weight', accessType: 'read' },
          { recordType: 'Weight', accessType: 'write' },
        ]);
        (fetchMeasurementsRange as jest.Mock).mockImplementationOnce(
          async (_start: string, end: string) => [
            { entry_date: addDays(end, -1), weight: 80 },
          ]
        );
        const failure = new Error(`${operation} failed`);
        if (operation === 'native read') {
          jest.mocked(readRecords).mockRejectedValueOnce(failure);
        } else {
          mockGranted.mockRejectedValueOnce(failure);
        }
        await runWriteback();
        expect(warnings()).toEqual([
          expect.stringContaining('Deferred 1 export across 1 day'),
        ]);
        expect(warnings()[0]).toContain('read or permission lookup failed');
        expect(addLog).toHaveBeenCalledWith(
          expect.stringContaining(failure.message),
          'DEBUG'
        );
        expect(mockSaveCursor).not.toHaveBeenCalled();
        expect(mockInsert).not.toHaveBeenCalled();
      } finally {
        AppState.currentState = previous;
      }
    }
  );

  it('discards a read if Weight access was revoked mid-sync', async () => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    try {
      prefs({ writebackWeightEnabled: true });
      const write = { recordType: 'Weight', accessType: 'write' };
      mockGranted
        .mockResolvedValueOnce([
          write,
          { recordType: 'Weight', accessType: 'read' },
        ])
        .mockResolvedValueOnce([write]);
      (fetchMeasurementsRange as jest.Mock).mockResolvedValue([
        { entry_date: '2026-06-01', weight: 80 },
      ]);
      await expect(writebackPhase(['2026-06-01'])).resolves.toBe(false);
      expect(warnings()[0]).toContain('read permission unavailable');
      expect(mockInsert).not.toHaveBeenCalled();
      // Read access disappeared, but export consent remains enabled. Only
      // the pending marker may be stored, never a completed signature.
      expect(mockDelete).not.toHaveBeenCalled();
      expect(mockSavePref.mock.calls).toEqual([
        ['writebackBodyWeightSig:2026-06-01', ''],
      ]);
    } finally {
      AppState.currentState = previous;
    }
  });

  it('keeps the cursor for a restricted read, finishes unrelated writes and retries with background access', async () => {
    const previous = AppState.currentState;
    AppState.currentState = 'background';
    try {
      prefs({ writebackWeightEnabled: true, writebackNutritionEnabled: true });
      const grants = [
        { recordType: 'Nutrition', accessType: 'write' },
        { recordType: 'Weight', accessType: 'write' },
        { recordType: 'Weight', accessType: 'read' },
      ];
      mockGranted.mockResolvedValue(grants);
      (fetchMeasurementsRange as jest.Mock).mockResolvedValue([
        { entry_date: '2026-06-01', weight: 80 },
      ]);
      await expect(writebackPhase(['2026-06-01'])).resolves.toBe(false);
      expect(mockInsert).toHaveBeenCalledTimes(1);
      expect(mockInsert.mock.calls[0][0][0].recordType).toBe('Nutrition');
      mockGranted.mockResolvedValue([
        ...grants,
        { recordType: 'BackgroundAccessPermission', accessType: 'read' },
      ]);
      await expect(writebackPhase(['2026-06-01'])).resolves.toBe(true);
      expect(mockInsert.mock.calls[1][0][0].recordType).toBe('Weight');
    } finally {
      AppState.currentState = previous;
    }
  });

  it('summarizes earlier deferrals even when a later write hits the quota', async () => {
    const previous = AppState.currentState;
    AppState.currentState = 'background';
    try {
      prefs({ writebackWeightEnabled: true, writebackNutritionEnabled: true });
      mockGranted.mockResolvedValue([
        { recordType: 'Nutrition', accessType: 'write' },
        { recordType: 'Weight', accessType: 'write' },
        { recordType: 'Weight', accessType: 'read' },
      ]);
      (fetchMeasurementsRange as jest.Mock).mockResolvedValue([
        { entry_date: '2026-06-01', weight: 80 },
      ]);
      mockInsert.mockRejectedValueOnce(new Error('quota'));
      const { isQuotaExceededError } = jest.requireMock(
        '../../../src/services/healthconnect/index'
      );
      isQuotaExceededError.mockReturnValueOnce(false).mockReturnValueOnce(true);
      await expect(writebackPhase(['2026-06-01'])).resolves.toBe(false);
      expect(warnings()).toHaveLength(2);
      expect(warnings()).toContainEqual(
        expect.stringContaining('Deferred 1 export across 1 day')
      );
      expect(warnings()).toContainEqual(
        expect.stringContaining('quota exceeded')
      );
    } finally {
      AppState.currentState = previous;
    }
  });

  it('holds the cursor when a quota error stops the run early', async () => {
    prefs({ writebackNutritionEnabled: true });
    mockInsert.mockRejectedValue(new Error('quota'));
    const { isQuotaExceededError } = jest.requireMock(
      '../../../src/services/healthconnect/index'
    );
    (isQuotaExceededError as jest.Mock).mockReturnValueOnce(true);
    await runWriteback();
    expect(mockSaveCursor).not.toHaveBeenCalled();
  });
});

describe('removeWrittenData', () => {
  const key = '@HealthConnect:writebackBodyWeightIds:2026-06-01';
  beforeEach(async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(key, JSON.stringify(['mine']));
    await AsyncStorage.setItem(
      key.replace('06-01', '06-02'),
      JSON.stringify(['tomorrow'])
    );
    await AsyncStorage.setItem(
      key.replace(':writeback', ':someone-else:writeback'),
      JSON.stringify(['theirs'])
    );
    mockGranted.mockResolvedValue([
      { recordType: 'Weight', accessType: 'write' },
    ]);
  });
  it('limits removal to tracked IDs within the day range and leaves switches enabled', async () => {
    expect(
      await removeWrittenData({ from: '2026-06-01', to: '2026-06-01' })
    ).toEqual({ ok: true });
    expect(mockDelete).toHaveBeenCalledWith('Weight', [], ['mine']);
    expect(mockDeleteByRange).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(key)).toBeNull();
    expect(
      await AsyncStorage.getItem(key.replace('06-01', '06-02'))
    ).not.toBeNull();
    expect(
      await AsyncStorage.getItem(
        key.replace(':writeback', ':someone-else:writeback')
      )
    ).not.toBeNull();
    expect(mockSavePref).not.toHaveBeenCalledWith(
      'writebackWeightEnabled',
      false
    );
  });
  it('keeps failed IDs for retry, clears stale signatures and disables switches on full removal', async () => {
    const sig = key.replace('Ids:', 'Sig:');
    await AsyncStorage.setItem(sig, JSON.stringify('last'));
    mockDelete.mockRejectedValueOnce(new Error('denied'));
    expect(await removeWrittenData(null)).toEqual({ ok: false });
    expect(await AsyncStorage.getItem(key)).not.toBeNull();
    expect(await AsyncStorage.getItem(sig)).toBeNull();
    expect(mockSavePref).toHaveBeenCalledWith('writebackWeightEnabled', false);
  });
  it('does not discard tracked records after write permission is revoked', async () => {
    mockGranted.mockResolvedValue([]);
    expect(await removeWrittenData(null)).toEqual({ ok: false });
    expect(await AsyncStorage.getItem(key)).not.toBeNull();
  });
});
describe('estimated VO2 max write-back', () => {
  const estimate = {
    vo2Max: {
      value: 48,
      runs: 3,
      from: '2026-06-01',
      to: '2026-06-02',
      series: [{ day: '2026-06-01', value: 47.5 }],
    },
    power: null,
  };
  const { saveLastWritebackTime } = jest.requireMock(
    '../../../src/services/storage'
  );

  beforeEach(() => {
    // Earlier tests leave a quota failure on these; start from a working store.
    mockInsert.mockReset();
    mockInsert.mockResolvedValue([]);
    mockDelete.mockReset();
    mockDelete.mockResolvedValue(undefined);
    (
      jest.requireMock('../../../src/services/healthconnect/index')
        .isQuotaExceededError as jest.Mock
    ).mockReturnValue(false);
    (fetchRunEstimates as jest.Mock).mockResolvedValue(estimate);
    mockGranted.mockResolvedValue([
      { recordType: 'Vo2Max', accessType: 'write' },
    ]);
  });

  it('writes the run day estimate and leaves other days empty', async () => {
    prefs({ writebackVo2MaxEnabled: true });
    await expect(writebackPhase(['2026-06-01', '2026-06-02'])).resolves.toBe(
      true
    );
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(mockInsert.mock.calls[0][0][0]).toMatchObject({
      recordType: 'Vo2Max',
      vo2MillilitersPerMinuteKilogram: 47.5,
    });
    expect(mockSummary).not.toHaveBeenCalled();
  });

  it('writes nothing while the switch is off', async () => {
    prefs({ writebackVo2MaxEnabled: false });
    await writebackPhase(['2026-06-01']);
    expect(fetchRunEstimates).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('writes nothing without the write permission', async () => {
    prefs({ writebackVo2MaxEnabled: true });
    mockGranted.mockResolvedValue([]);
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(true);
    expect(fetchRunEstimates).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('does not hold the cursor when the estimate cannot be read', async () => {
    prefs({ writebackVo2MaxEnabled: true });
    (fetchRunEstimates as jest.Mock).mockRejectedValue(new Error('404'));
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(true);
    await runWriteback();
    expect(saveLastWritebackTime).toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('removes the record of a day whose run was left out of the estimate', async () => {
    prefs({ writebackVo2MaxEnabled: true });
    await writebackPhase(['2026-06-01']);
    (fetchRunEstimates as jest.Mock).mockResolvedValue({
      vo2Max: null,
      power: null,
    });
    await writebackPhase(['2026-06-01']);
    expect(mockDelete).toHaveBeenCalledWith(
      'Vo2Max',
      [],
      [expect.stringMatching(/^sparky-vo2-2026-06-01-/)]
    );
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });
});

jest.mock('../../../src/services/shared/writebackAccount', () => ({
  ...jest.requireActual('../../../src/services/shared/writebackAccount'),
  enqueueWriteback: (_skip: unknown, run: (arg: unknown) => unknown) =>
    run({
      key: (name: string) => mockScope + name,
      current: () => true,
      check: () => {},
    }),
}));

describe('ownership across upgrades and interrupted writes', () => {
  const day = '2026-06-01';
  const ids = 'writebackNutritionIds:' + day;
  const legacy = '@HealthConnect:' + ids;
  it('leaves legacy IDs alone, still writes clean days and ignores empty lists', async () => {
    prefs({ writebackNutritionEnabled: true });
    await AsyncStorage.setItem(legacy, JSON.stringify(['legacy']));
    try {
      await writebackPhase([day, '2026-06-02']);
      expect(mockInsert).toHaveBeenCalledTimes(1);
      expect(store[ids]).toBeUndefined();
      expect(store['writebackNutritionIds:2026-06-02']).toHaveLength(1);
      await writebackPhase([day]);
      expect(mockInsert).toHaveBeenCalledTimes(1);
      expect(mockDelete).not.toHaveBeenCalled();
      expect(await AsyncStorage.getItem(legacy)).toBe(
        JSON.stringify(['legacy'])
      );
      await AsyncStorage.setItem(legacy, '[]');
      await writebackPhase([day]);
      expect(mockInsert).toHaveBeenCalledTimes(2);
    } finally {
      await AsyncStorage.removeItem(legacy);
    }
  });
  it('does not insert if reservation fails and keeps the marker after a lost native response', async () => {
    prefs({ writebackNutritionEnabled: true });
    mockSavePref
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('full'));
    await writebackPhase([day]);
    expect(mockInsert).not.toHaveBeenCalled();
    mockInsert.mockRejectedValueOnce(new Error('lost reply'));
    await writebackPhase([day]);
    const reserved = mockInsert.mock.calls[0][0][0].metadata.clientRecordId;
    expect(store[ids]).toEqual([reserved]);
    expect(store['writebackNutritionSig:' + day]).toBe('');
    await writebackPhase([day]);
    expect(mockDelete).toHaveBeenCalledWith('Nutrition', [], [reserved]);
  });
});
