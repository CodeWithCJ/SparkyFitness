import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  insertRecords,
  deleteRecordsByUuids,
  deleteRecordsByTimeRange,
  getGrantedPermissions,
} from 'react-native-health-connect';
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
  const { saveLastWritebackTime } = jest.requireMock(
    '../../../src/services/storage'
  );
  const mockSaveCursor = saveLastWritebackTime as jest.Mock;

  it('advances the cursor after a completed run', async () => {
    prefs({ writebackNutritionEnabled: true });
    await runWriteback();
    expect(mockSaveCursor).toHaveBeenCalled();
  });

  it('does not advance the cursor when a native body replacement fails', async () => {
    prefs({ writebackWeightEnabled: true });
    mockGranted.mockResolvedValue([
      { recordType: 'Weight', accessType: 'write' },
      { recordType: 'Nutrition', accessType: 'write' },
    ]);
    (fetchMeasurementsRange as jest.Mock).mockImplementation(
      async (start: string) => [{ entry_date: start, weight: 80 }]
    );
    mockInsert.mockRejectedValueOnce(new Error('write failed'));
    await runWriteback();
    expect(mockInsert).toHaveBeenCalled();
    expect(mockSaveCursor).not.toHaveBeenCalled();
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
    run({ key: (name: string) => name, current: () => true, check: () => {} }),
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
