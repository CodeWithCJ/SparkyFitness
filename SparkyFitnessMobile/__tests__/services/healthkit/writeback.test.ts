import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  saveCategorySample,
  saveCorrelationSample,
  saveQuantitySample,
  deleteObjects,
  authorizationStatusFor,
} from '@kingstinct/react-native-healthkit';
import { fetchDailySummary } from '../../../src/services/api/dailySummaryApi';
import { fetchRunEstimates } from '../../../src/services/api/reportsApi';
import {
  fetchMeasurementsRange,
  fetchWaterIntakeLog,
} from '../../../src/services/api/measurementsApi';
import {
  loadHealthPreference,
  saveHealthPreference,
} from '../../../src/services/healthkit/preferences';
import {
  writebackPhase,
  runWriteback,
  removeWrittenData,
} from '../../../src/services/healthkit/writeback';
import i18n, { initializeI18n } from '../../../src/localization/i18n';
import { catalogText } from '../../helpers/catalogText';

jest.mock('../../../src/services/api/dailySummaryApi', () => ({
  fetchDailySummary: jest.fn(),
}));
jest.mock('../../../src/services/api/measurementsApi', () => ({
  fetchWaterIntakeLog: jest.fn(),
  fetchMeasurementsRange: jest.fn(),
}));
jest.mock('../../../src/services/api/reportsApi', () => ({
  fetchRunEstimates: jest.fn(),
}));
jest.mock('../../../src/services/api/oralCareApi', () => ({
  fetchOralCareSessions: jest.fn().mockResolvedValue([]),
}));
jest.mock('../../../src/utils/loggedMealCollapse', () => ({
  resolveCollapsedFoodEntries: jest.fn((_date: string, entries: unknown) =>
    Promise.resolve(entries)
  ),
}));
jest.mock('../../../src/services/healthkit/preferences', () => ({
  loadHealthPreference: jest.fn(),
  saveHealthPreference: jest.fn(),
  HEALTH_PREFERENCE_PREFIX: '@HealthKit',
}));
jest.mock('../../../src/services/storage', () => ({
  loadLastWritebackTime: jest.fn().mockResolvedValue(null),
  saveLastWritebackTime: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../../src/services/LogService', () => ({ addLog: jest.fn() }));

// HealthKit save/delete/auth come from the global jest.setup mock; grab handles to
// configure deterministic returns per test.
const mockSaveCorrelation = saveCorrelationSample as jest.Mock;
const mockSaveQuantity = saveQuantitySample as jest.Mock;
const mockDeleteObjects = deleteObjects as jest.Mock;
const mockAuthStatus = authorizationStatusFor as jest.Mock;
const mockSummary = fetchDailySummary as jest.Mock;
const mockWaterLog = fetchWaterIntakeLog as jest.Mock;
const mockLoadPref = loadHealthPreference as jest.Mock;
const mockSavePref = saveHealthPreference as jest.Mock;

const ENERGY = 'HKQuantityTypeIdentifierDietaryEnergyConsumed';
const PROTEIN = 'HKQuantityTypeIdentifierDietaryProtein';
const SODIUM = 'HKQuantityTypeIdentifierDietarySodium';
const WATER = 'HKQuantityTypeIdentifierDietaryWater';
const FOOD_CORRELATION = 'HKCorrelationTypeIdentifierFood';
const SHARING_AUTHORIZED = 2;
const SHARING_DENIED = 1;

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
// loadHealthPreference — this is what lets us verify the signature-skip + replace logic.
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
  mockAuthStatus.mockReturnValue(SHARING_AUTHORIZED);
  mockDeleteObjects.mockResolvedValue(1);
  mockSaveQuantity.mockResolvedValue({ uuid: 'water-1' });
  mockSaveCorrelation.mockResolvedValue({
    uuid: 'corr-1',
    objects: [
      { uuid: 'obj-energy', quantityType: ENERGY },
      { uuid: 'obj-protein', quantityType: PROTEIN },
    ],
  });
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
  it('saves the check-in body fat (#2465) without loading the daily summary', async () => {
    prefs({ writebackBodyFatEnabled: true });
    (fetchMeasurementsRange as jest.Mock).mockResolvedValue([
      {
        id: 'c1',
        user_id: 'u1',
        entry_date: '2026-06-01',
        body_fat_percentage: 22.5,
        updated_at: '2026-06-01T08:00:00Z',
      },
    ]);
    const { queryQuantitySamples } = jest.requireMock(
      '@kingstinct/react-native-healthkit'
    );
    (queryQuantitySamples as jest.Mock).mockResolvedValue([]);
    await writebackPhase(['2026-06-01']);
    expect(mockSummary).not.toHaveBeenCalled();
    expect(mockSaveQuantity).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierBodyFatPercentage',
      '%',
      0.225,
      expect.any(Date),
      expect.any(Date),
      expect.objectContaining({ SparkyBodyWriteback: expect.any(String) })
    );
  });

  it('does nothing when both metrics are disabled', async () => {
    prefs({
      writebackNutritionEnabled: false,
      writebackHydrationEnabled: false,
    });
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation).not.toHaveBeenCalled();
    expect(mockSaveQuantity).not.toHaveBeenCalled();
  });

  it('skips a metric whose write permission is not granted', async () => {
    prefs({ writebackNutritionEnabled: true });
    mockAuthStatus.mockReturnValue(SHARING_DENIED); // energy not authorized
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation).not.toHaveBeenCalled();
  });

  it('skips entries imported from a provider (source set)', async () => {
    prefs({ writebackNutritionEnabled: true });
    mockSummary.mockResolvedValue({
      foodEntries: [{ ...foodEntry, source: 'apple_health' }],
      waterIntake: 0,
    });
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation).not.toHaveBeenCalled(); // nothing originated in Sparky
  });

  it('writes nutrition as a Food correlation and tracks UUIDs grouped by type', async () => {
    prefs({ writebackNutritionEnabled: true });
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation).toHaveBeenCalledTimes(1);
    expect(mockSaveCorrelation.mock.calls[0][0]).toBe(FOOD_CORRELATION);
    // Contained-sample UUIDs grouped by quantityType, plus the correlation UUID.
    expect(store['writebackNutritionUuids:2026-06-01']).toEqual({
      [ENERGY]: ['obj-energy'],
      [PROTEIN]: ['obj-protein'],
      [FOOD_CORRELATION]: ['corr-1'],
    });
  });

  it('attaches the food name and capitalized meal label as correlation metadata', async () => {
    prefs({ writebackNutritionEnabled: true });
    await writebackPhase(['2026-06-01']);
    // metadata is the 5th arg to saveCorrelationSample(type, samples, start, end, metadata)
    expect(mockSaveCorrelation.mock.calls[0][4]).toMatchObject({
      HKFoodType: 'Eggs',
      Meal: 'Breakfast', // meal_type 'breakfast' → canonical label (HealthKit has no meal field)
    });
  });

  it('localizes known meal metadata for Polish HealthKit users', async () => {
    await initializeI18n('pl');
    prefs({ writebackNutritionEnabled: true });
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation.mock.calls[0][4]).toMatchObject({
      Meal: catalogText('pl', 'mealTypes.breakfast'),
    });
    await i18n.changeLanguage('en');
  });

  it('stamps the food name and meal label onto each contained sample (Apple Health reads sample metadata, not the correlation)', async () => {
    prefs({ writebackNutritionEnabled: true });
    await writebackPhase(['2026-06-01']);
    // samples are the 2nd arg to saveCorrelationSample(type, samples, start, end, metadata)
    const samples = mockSaveCorrelation.mock.calls[0][1] as {
      metadata?: Record<string, unknown>;
    }[];
    expect(samples.length).toBeGreaterThan(0);
    samples.forEach((s) => {
      expect(s.metadata).toMatchObject({
        HKFoodType: 'Eggs',
        Meal: 'Breakfast',
      });
    });
  });

  it("deletes the previous run's records grouped by type before saving", async () => {
    prefs({
      writebackNutritionEnabled: true,
      'writebackNutritionUuids:2026-06-01': {
        [ENERGY]: ['old-energy'],
        [FOOD_CORRELATION]: ['old-corr'],
      },
    });
    await writebackPhase(['2026-06-01']);
    expect(mockDeleteObjects).toHaveBeenCalledWith(ENERGY, {
      uuids: ['old-energy'],
    });
    expect(mockDeleteObjects).toHaveBeenCalledWith(FOOD_CORRELATION, {
      uuids: ['old-corr'],
    });
    expect(mockSaveCorrelation).toHaveBeenCalledTimes(1);
  });

  it('filters a denied nutrient out of the correlation but still writes the food', async () => {
    prefs({ writebackNutritionEnabled: true });
    mockAuthStatus.mockImplementation((t: string) =>
      t === SODIUM ? SHARING_DENIED : SHARING_AUTHORIZED
    );
    mockSummary.mockResolvedValue({
      foodEntries: [{ ...foodEntry, sodium: 500 }],
      waterIntake: 0,
    });
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation).toHaveBeenCalledTimes(1);
    const samples = mockSaveCorrelation.mock.calls[0][1] as {
      quantityType: string;
    }[];
    const types = samples.map((s) => s.quantityType);
    expect(types).toContain(ENERGY);
    expect(types).not.toContain(SODIUM); // denied nutrient dropped, food still written
  });

  it('does not advance the signature when a save fails (retries next run)', async () => {
    prefs({ writebackNutritionEnabled: true });
    mockSaveCorrelation.mockResolvedValueOnce(undefined); // save failed this run
    await writebackPhase(['2026-06-01']);
    // UUID map persisted (empty), but signature withheld so the next run retries.
    expect(store['writebackNutritionUuids:2026-06-01']).toEqual({});
    expect(store['writebackNutritionSig:2026-06-01']).toBeUndefined();

    await writebackPhase(['2026-06-01']); // unchanged data, but signature never advanced
    expect(mockSaveCorrelation).toHaveBeenCalledTimes(2);
  });

  it('carries forward undeleted nutrition UUIDs and withholds the signature when a delete fails', async () => {
    prefs({
      writebackNutritionEnabled: true,
      'writebackNutritionUuids:2026-06-01': {
        [ENERGY]: ['old-energy'],
        [FOOD_CORRELATION]: ['old-corr'],
      },
    });
    mockDeleteObjects.mockRejectedValue(new Error('permission revoked'));
    await writebackPhase(['2026-06-01']);

    // Old UUIDs we couldn't delete are kept alongside the freshly-written ones, so a later
    // run retries the delete rather than orphaning them in HealthKit.
    const map = store['writebackNutritionUuids:2026-06-01'] as Record<
      string,
      string[]
    >;
    expect(map[ENERGY]).toEqual(
      expect.arrayContaining(['obj-energy', 'old-energy'])
    );
    expect(map[FOOD_CORRELATION]).toEqual(
      expect.arrayContaining(['corr-1', 'old-corr'])
    );
    // Signature withheld so the next run re-enters and retries the delete.
    expect(store['writebackNutritionSig:2026-06-01']).toBeUndefined();
  });

  it('carries forward undeleted water UUIDs and withholds the signature when its delete fails', async () => {
    prefs({
      writebackHydrationEnabled: true,
      'writebackHydrationUuids:2026-06-01': ['old-water'],
    });
    mockSummary.mockResolvedValue({ foodEntries: [], waterIntake: 500 });
    mockWaterLog.mockResolvedValue([manualLogEntry()]);
    mockDeleteObjects.mockRejectedValue(new Error('boom'));
    await writebackPhase(['2026-06-01']);

    expect(store['writebackHydrationUuids:2026-06-01']).toEqual(
      expect.arrayContaining(['water-1', 'old-water'])
    );
    expect(store['writebackHydrationSig:2026-06-01']).toBeUndefined();
  });

  it('makes no HealthKit writes on an unchanged second run', async () => {
    prefs({ writebackNutritionEnabled: true });
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1000);
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation).toHaveBeenCalledTimes(1);
    const deletesAfterFirst = mockDeleteObjects.mock.calls.length;

    // Version differs (Date.now changed) but the day's content is identical → skip.
    nowSpy.mockReturnValue(2000);
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation).toHaveBeenCalledTimes(1); // no new save
    expect(mockDeleteObjects.mock.calls.length).toBe(deletesAfterFirst); // no new delete
    nowSpy.mockRestore();
  });

  it('writes a hydration sample per manually-logged drink at its real timestamp (#1939)', async () => {
    prefs({ writebackHydrationEnabled: true });
    mockSummary.mockResolvedValue({ foodEntries: [], waterIntake: 500 });
    mockWaterLog.mockResolvedValue([manualLogEntry(500)]);
    await writebackPhase(['2026-06-01']);
    expect(mockSaveQuantity).toHaveBeenCalledWith(
      WATER,
      'mL',
      500,
      expect.any(Date),
      expect.any(Date),
      expect.anything()
    );
    expect(store['writebackHydrationUuids:2026-06-01']).toEqual(['water-1']);
  });

  it('writes one sample per ledger row and never re-exports a provider-synced row', async () => {
    prefs({ writebackHydrationEnabled: true });
    mockSummary.mockResolvedValue({ foodEntries: [], waterIntake: 750 });
    mockWaterLog.mockResolvedValue([
      manualLogEntry(500, '2026-06-01T09:00:00.000Z'),
      { ...manualLogEntry(250, '2026-06-01T15:00:00.000Z'), id: 'log-2' },
      {
        ...manualLogEntry(1000, '2026-06-01T08:00:00.000Z'),
        id: 'log-3',
        source: 'healthkit', // imported -- must not be re-exported
      },
    ]);
    await writebackPhase(['2026-06-01']);
    expect(mockSaveQuantity).toHaveBeenCalledTimes(2);
    expect(mockSaveQuantity).not.toHaveBeenCalledWith(
      WATER,
      'mL',
      1000,
      expect.anything(),
      expect.anything(),
      expect.anything()
    );
  });

  it('folds food-derived water into one synthetic noon-anchored sample (#1557, #1629)', async () => {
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
    mockWaterLog.mockResolvedValue([]); // no ledger rows -- all from food
    await writebackPhase(['2026-06-01']);
    expect(mockSaveQuantity).toHaveBeenCalledTimes(1);
    expect(mockSaveQuantity).toHaveBeenCalledWith(
      WATER,
      'mL',
      300,
      expect.any(Date),
      expect.any(Date),
      expect.anything()
    );
  });

  it('deletes the previous water record when there is nothing left to write', async () => {
    prefs({
      writebackHydrationEnabled: true,
      'writebackHydrationUuids:2026-06-01': ['old-water'],
    });
    mockSummary.mockResolvedValue({ foodEntries: [], waterIntake: 0 });
    mockWaterLog.mockResolvedValue([]);
    await writebackPhase(['2026-06-01']);
    expect(mockSaveQuantity).not.toHaveBeenCalled();
    expect(mockDeleteObjects).toHaveBeenCalledWith(WATER, {
      uuids: ['old-water'],
    });
  });

  // Regression: a pre-noon run used to store the empty signature, making every
  // later run that day report "unchanged — skipped" regardless of the total.
  // Real ledger rows carry a concrete logged_at and never defer (this fixed
  // the "hydration can't be written before noon" bug); only the synthetic
  // food-water remainder still anchors to noon and can defer.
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

    expect(mockSaveQuantity).not.toHaveBeenCalled();
    expect(store[`writebackHydrationSig:${tomorrow}`]).toBeUndefined();
  });

  it('returns true once all dates are attempted (no quota concept)', async () => {
    prefs({ writebackNutritionEnabled: true });
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(true);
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

  it('holds the cursor when the body check-in read fails, so those dates retry', async () => {
    prefs({ writebackWeightEnabled: true });
    (fetchMeasurementsRange as jest.Mock).mockRejectedValue(
      new Error('offline')
    );
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(false);
    await runWriteback();
    expect(mockSaveCursor).not.toHaveBeenCalled();
    expect(mockSaveQuantity).not.toHaveBeenCalled();
  });

  it('advances the cursor (without holding it) when a metric is not authorized', async () => {
    prefs({ writebackNutritionEnabled: true });
    mockAuthStatus.mockReturnValue(SHARING_DENIED); // nothing granted
    await runWriteback();
    expect(mockSaveCorrelation).not.toHaveBeenCalled();
    expect(mockSaveCursor).toHaveBeenCalled(); // skipped without holding the cursor
  });
});

describe('removeWrittenData (body measurements)', () => {
  it('keeps tracked UUIDs of a body type whose sharing permission is gone, and reports it incomplete', async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(
      '@HealthKit:writebackBodyWeightUuids:2026-06-01',
      JSON.stringify(['uuid-weight'])
    );
    await AsyncStorage.setItem(
      '@HealthKit:writebackBodyWeightSig:2026-06-01',
      '"sig"'
    );
    // Height was never turned on: an empty list is not a sample left behind.
    await AsyncStorage.setItem(
      '@HealthKit:writebackBodyHeightUuids:2026-06-01',
      JSON.stringify([])
    );
    mockAuthStatus.mockReturnValue(SHARING_DENIED); // sharing taken away

    const result = await removeWrittenData(null);
    expect(result).toEqual({ ok: false });
    expect(mockDeleteObjects).not.toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierBodyMass',
      expect.anything()
    );

    const remaining = await AsyncStorage.getAllKeys();
    expect(remaining).toContain(
      '@HealthKit:writebackBodyWeightUuids:2026-06-01'
    );
    expect(remaining).not.toContain(
      '@HealthKit:writebackBodyWeightSig:2026-06-01'
    );
    expect(remaining).not.toContain(
      '@HealthKit:writebackBodyHeightUuids:2026-06-01'
    );
  });

  it('keeps UUID lists when deleting that type fails, and clears only its signature', async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(
      '@HealthKit:writebackBodyWeightUuids:2026-06-01',
      JSON.stringify(['uuid-weight'])
    );
    await AsyncStorage.setItem(
      '@HealthKit:writebackBodyWeightSig:2026-06-01',
      '"sig"'
    );
    await AsyncStorage.setItem(
      '@HealthKit:writebackBodyBodyFatUuids:2026-06-01',
      JSON.stringify(['uuid-fat'])
    );
    mockDeleteObjects.mockImplementation((type: string) =>
      type === 'HKQuantityTypeIdentifierBodyMass'
        ? Promise.reject(new Error('denied'))
        : Promise.resolve(1)
    );

    const result = await removeWrittenData(null);
    expect(result).toEqual({ ok: false });

    const remaining = await AsyncStorage.getAllKeys();
    // Weight failed: the next write still needs the UUIDs to delete the survivor.
    expect(remaining).toContain(
      '@HealthKit:writebackBodyWeightUuids:2026-06-01'
    );
    expect(remaining).not.toContain(
      '@HealthKit:writebackBodyWeightSig:2026-06-01'
    );
    // Body fat succeeded: both keys go.
    expect(remaining).not.toContain(
      '@HealthKit:writebackBodyBodyFatUuids:2026-06-01'
    );
    mockDeleteObjects.mockReset();
    mockDeleteObjects.mockResolvedValue(1);
  });
});

describe('removeWrittenData (cleanup)', () => {
  it('keeps exercise key lists when deleting written workouts fails', async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(
      '@HealthKit:writebackExerciseKeys:2026-06-01',
      JSON.stringify(['sparky-exercise-individual-e1'])
    );
    await AsyncStorage.setItem(
      '@HealthKit:writebackExerciseSig:2026-06-01',
      '"sig"'
    );
    // The exercise removal deletes by marker (an AND filter); fail those.
    mockDeleteObjects.mockImplementation((_type: string, filter: object) =>
      'AND' in filter ? Promise.reject(new Error('locked')) : Promise.resolve(0)
    );

    const result = await removeWrittenData(null);
    expect(result).toEqual({ ok: false });

    const remaining = await AsyncStorage.getAllKeys();
    expect(remaining).toContain('@HealthKit:writebackExerciseKeys:2026-06-01');
    expect(remaining).not.toContain(
      '@HealthKit:writebackExerciseSig:2026-06-01'
    );
    mockDeleteObjects.mockReset();
    mockDeleteObjects.mockResolvedValue(0);
  });

  it('full purge: range-deletes each type all-time, clears tracking, disables writeback', async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(
      '@HealthKit:writebackNutritionUuids:2026-06-01',
      JSON.stringify({ [ENERGY]: ['u1'] })
    );
    await AsyncStorage.setItem(
      '@HealthKit:writebackHydrationSig:2026-06-15',
      '"sig"'
    );
    await AsyncStorage.setItem('@HealthKit:syncDuration', '"daily"'); // unrelated — must survive

    const result = await removeWrittenData(null);
    expect(result).toEqual({ ok: true });

    // Predicate (range) delete per sample type — catches orphans, not just tracked UUIDs.
    const allTime = {
      date: expect.objectContaining({ endDate: expect.any(Date) }),
    };
    expect(mockDeleteObjects).toHaveBeenCalledWith(ENERGY, allTime);
    expect(mockDeleteObjects).toHaveBeenCalledWith(WATER, allTime);
    expect(mockDeleteObjects).toHaveBeenCalledWith(FOOD_CORRELATION, allTime);
    // Body types are removed only where the app may write them (all here).
    expect(mockDeleteObjects).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierBodyMass',
      allTime
    );

    const remaining = await AsyncStorage.getAllKeys();
    expect(remaining).not.toContain(
      '@HealthKit:writebackNutritionUuids:2026-06-01'
    );
    expect(remaining).not.toContain(
      '@HealthKit:writebackHydrationSig:2026-06-15'
    );
    expect(remaining).toContain('@HealthKit:syncDuration');

    expect(mockSavePref).toHaveBeenCalledWith(
      'writebackNutritionEnabled',
      false
    );
    expect(mockSavePref).toHaveBeenCalledWith(
      'writebackHydrationEnabled',
      false
    );
  });

  it('date range: range-deletes with start+end, clears only in-range tracking, keeps writeback on', async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(
      '@HealthKit:writebackNutritionUuids:2026-06-10',
      JSON.stringify({ [ENERGY]: ['in'] })
    );
    await AsyncStorage.setItem(
      '@HealthKit:writebackNutritionUuids:2026-06-20',
      JSON.stringify({ [ENERGY]: ['out'] })
    );

    const result = await removeWrittenData({
      from: '2026-06-08',
      to: '2026-06-12',
    });
    expect(result).toEqual({ ok: true });
    expect(mockDeleteObjects).toHaveBeenCalledWith(WATER, {
      date: expect.objectContaining({
        startDate: expect.any(Date),
        endDate: expect.any(Date),
      }),
    });

    const remaining = await AsyncStorage.getAllKeys();
    expect(remaining).not.toContain(
      '@HealthKit:writebackNutritionUuids:2026-06-10'
    ); // in range → cleared
    expect(remaining).toContain(
      '@HealthKit:writebackNutritionUuids:2026-06-20'
    ); // out of range → kept
    expect(mockSavePref).not.toHaveBeenCalledWith(
      'writebackNutritionEnabled',
      false
    );
  });

  it('reports partial failure (ok=false) when a delete throws', async () => {
    await AsyncStorage.clear();
    mockDeleteObjects.mockRejectedValueOnce(new Error('denied'));
    const result = await removeWrittenData(null);
    expect(result).toEqual({ ok: false });
  });
});

describe('toothbrushing writeback', () => {
  const {
    fetchOralCareSessions,
  } = require('../../../src/services/api/oralCareApi');
  const mockSessions = fetchOralCareSessions as jest.Mock;
  const mockSaveCategory = saveCategorySample as jest.Mock;
  const BRUSH = 'HKCategoryTypeIdentifierToothbrushingEvent';
  const session = (overrides: Record<string, unknown>) => ({
    id: 's1',
    care_type: 'brushing',
    provider: 'manual',
    start_time: '2026-06-01T08:00:00.000Z',
    duration_seconds: 120,
    ...overrides,
  });

  beforeEach(() => {
    mockSaveCategory.mockResolvedValue({ uuid: 'brush-1' });
  });

  it('writes only brushes logged in Sparky that have a duration', async () => {
    prefs({ writebackToothbrushingEnabled: true });
    mockSessions.mockResolvedValue([
      session({ id: 'manual' }),
      session({
        id: 'timer',
        provider: 'timer',
        start_time: '2026-06-01T21:00:00.000Z',
      }),
      session({ id: 'synced', provider: 'HealthKit' }),
      session({ id: 'untimed', duration_seconds: null }),
      session({ id: 'floss', care_type: 'flossing' }),
    ]);

    await writebackPhase(['2026-06-01']);

    expect(mockSaveCategory).toHaveBeenCalledTimes(2);
    expect(mockSaveCategory).toHaveBeenCalledWith(
      BRUSH,
      0,
      new Date('2026-06-01T08:00:00.000Z'),
      new Date('2026-06-01T08:02:00.000Z'),
      expect.objectContaining({ SparkyWritebackVersion: expect.any(Number) })
    );
    // Toothbrushing alone never needs the diary summary.
    expect(mockSummary).not.toHaveBeenCalled();
  });

  it('replaces the brushes it wrote before and skips an unchanged day', async () => {
    prefs({
      writebackToothbrushingEnabled: true,
      'writebackToothbrushingUuids:2026-06-01': ['old-brush'],
    });
    mockSessions.mockResolvedValue([session({})]);

    await writebackPhase(['2026-06-01']);
    expect(mockDeleteObjects).toHaveBeenCalledWith(BRUSH, {
      uuids: ['old-brush'],
    });
    expect(store['writebackToothbrushingUuids:2026-06-01']).toEqual([
      'brush-1',
    ]);

    mockSaveCategory.mockClear();
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCategory).not.toHaveBeenCalled();
  });

  it('skips toothbrushing when its write permission is not granted', async () => {
    prefs({ writebackToothbrushingEnabled: true });
    mockAuthStatus.mockImplementation((type: string) =>
      type === BRUSH ? SHARING_DENIED : SHARING_AUTHORIZED
    );
    mockSessions.mockResolvedValue([session({})]);
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCategory).not.toHaveBeenCalled();
  });

  it('removes written brushes with the rest of the written data', async () => {
    prefs({});
    (AsyncStorage.getAllKeys as jest.Mock).mockResolvedValue([]);
    await removeWrittenData(null);
    expect(mockDeleteObjects).toHaveBeenCalledWith(BRUSH, expect.anything());
  });
});

describe('estimated VO2 max write-back', () => {
  const VO2 = 'HKQuantityTypeIdentifierVO2Max';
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
  const { queryQuantitySamples } = jest.requireMock(
    '@kingstinct/react-native-healthkit'
  );

  beforeEach(() => {
    (fetchRunEstimates as jest.Mock).mockResolvedValue(estimate);
    (queryQuantitySamples as jest.Mock).mockResolvedValue([]);
    mockSaveQuantity.mockResolvedValue({ uuid: 'vo2-1' });
    mockDeleteObjects.mockResolvedValue(1);
  });

  it('saves the run day estimate and leaves other days empty', async () => {
    prefs({ writebackVo2MaxEnabled: true });
    await expect(writebackPhase(['2026-06-01', '2026-06-02'])).resolves.toBe(
      true
    );
    expect(mockSaveQuantity).toHaveBeenCalledTimes(1);
    expect(mockSaveQuantity).toHaveBeenCalledWith(
      VO2,
      'ml/(kg*min)',
      47.5,
      expect.any(Date),
      expect.any(Date),
      expect.objectContaining({ SparkyVo2MaxWriteback: expect.any(String) })
    );
    expect(mockSummary).not.toHaveBeenCalled();
  });

  it('writes nothing while the switch is off', async () => {
    prefs({ writebackVo2MaxEnabled: false });
    await writebackPhase(['2026-06-01']);
    expect(fetchRunEstimates).not.toHaveBeenCalled();
    expect(mockSaveQuantity).not.toHaveBeenCalled();
  });

  it('skips the metric when sharing permission is not granted', async () => {
    prefs({ writebackVo2MaxEnabled: true });
    mockAuthStatus.mockReturnValue(SHARING_DENIED);
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(true);
    expect(fetchRunEstimates).not.toHaveBeenCalled();
    expect(mockSaveQuantity).not.toHaveBeenCalled();
  });

  it('does not hold the cursor when the estimate cannot be read', async () => {
    prefs({ writebackVo2MaxEnabled: true });
    (fetchRunEstimates as jest.Mock).mockRejectedValue(new Error('404'));
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(true);
    expect(mockSaveQuantity).not.toHaveBeenCalled();
  });

  it('removes the sample of a day whose run was left out of the estimate', async () => {
    prefs({ writebackVo2MaxEnabled: true });
    await writebackPhase(['2026-06-01']);
    (fetchRunEstimates as jest.Mock).mockResolvedValue({
      vo2Max: null,
      power: null,
    });
    await writebackPhase(['2026-06-01']);
    expect(mockDeleteObjects).toHaveBeenCalledWith(VO2, { uuids: ['vo2-1'] });
    expect(mockSaveQuantity).toHaveBeenCalledTimes(1);
  });

  it('removal deletes the VO2 max samples it may delete', async () => {
    prefs({});
    (AsyncStorage.getAllKeys as jest.Mock).mockResolvedValue([]);
    await removeWrittenData(null);
    expect(mockDeleteObjects).toHaveBeenCalledWith(VO2, expect.anything());
  });

  it('removal keeps tracked UUIDs of a VO2 max type whose sharing permission is gone', async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(
      '@HealthKit:writebackVo2MaxUuids:2026-06-01',
      JSON.stringify(['vo2-1'])
    );
    await AsyncStorage.setItem(
      '@HealthKit:writebackVo2MaxSig:2026-06-01',
      '"sig"'
    );
    // An earlier test leaves getAllKeys stubbed empty; name the keys here.
    (AsyncStorage.getAllKeys as jest.Mock).mockResolvedValueOnce([
      '@HealthKit:writebackVo2MaxUuids:2026-06-01',
      '@HealthKit:writebackVo2MaxSig:2026-06-01',
    ]);
    mockAuthStatus.mockReturnValue(SHARING_DENIED);
    const result = await removeWrittenData(null);
    expect(result).toEqual({ ok: false });
    expect(mockDeleteObjects).not.toHaveBeenCalledWith(VO2, expect.anything());
    // The UUID list is kept for the next write; only the signature is cleared.
    expect(
      await AsyncStorage.getItem('@HealthKit:writebackVo2MaxUuids:2026-06-01')
    ).toBe(JSON.stringify(['vo2-1']));
    expect(
      await AsyncStorage.getItem('@HealthKit:writebackVo2MaxSig:2026-06-01')
    ).toBeNull();
  });
});
