import { verifyConsentRetry } from '../../helpers/verifyConsentRetry';
import { addDays } from '../../../src/utils/dateUtils';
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
  it('keeps the last export intact if consent changes during the ordinary fetch', async () => {
    const sig = 'writebackBodyWeightSig:2026-06-01';
    prefs({ writebackWeightEnabled: true, [sig]: 'original' });
    (fetchMeasurementsRange as jest.Mock).mockImplementationOnce(async () => {
      store.writebackWeightEnabled = false;
      return [{ entry_date: '2026-06-01', weight: 81 }];
    });
    await writebackPhase(['2026-06-01']);
    expect(mockDeleteObjects).not.toHaveBeenCalled();
    expect(mockSaveQuantity).not.toHaveBeenCalled();
    expect(store[sig]).toBe('original');
  });

  it('still exports nutrition when retry preparation fails', async () => {
    prefs({ writebackWeightEnabled: true, writebackNutritionEnabled: true });
    (fetchMeasurementsRange as jest.Mock).mockResolvedValue([]);
    jest
      .mocked(AsyncStorage.getAllKeys)
      .mockRejectedValueOnce(new Error('unavailable'));
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(false);
    expect(mockSaveCorrelation).toHaveBeenCalled();
  });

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
    // A lost response cannot distinguish a failed save from a committed
    // correlation. Keep the exact marker for both the parent and children.
    const marker = mockSaveCorrelation.mock.calls[0][4].SparkyWritebackAttempt;
    expect(store['writebackNutritionUuids:2026-06-01']).toEqual({
      [ENERGY]: ['pending:' + marker],
      [PROTEIN]: ['pending:' + marker],
      [FOOD_CORRELATION]: ['pending:' + marker],
    });
    expect(store['writebackNutritionSig:2026-06-01']).toBe('');

    await writebackPhase(['2026-06-01']); // unchanged data, but signature never advanced
    expect(mockSaveCorrelation).toHaveBeenCalledTimes(2);
    for (const type of [ENERGY, PROTEIN, FOOD_CORRELATION]) {
      expect(mockDeleteObjects).toHaveBeenCalledWith(type, {
        metadata: { withMetadataKey: 'SparkyWritebackAttempt', value: marker },
      });
    }
  });

  it('keeps denied sodium through reservation and replacement, then cleans it up when sharing returns', async () => {
    const key = 'writebackNutritionUuids:2026-06-01';
    prefs({ writebackNutritionEnabled: true });
    mockSummary.mockResolvedValue({
      foodEntries: [{ ...foodEntry, sodium: 500 }],
    });
    mockSaveCorrelation.mockResolvedValueOnce({
      uuid: 'old-food',
      objects: [
        { uuid: 'old-energy', quantityType: ENERGY },
        { uuid: 'old-protein', quantityType: PROTEIN },
        { uuid: 'old-sodium', quantityType: SODIUM },
      ],
    });
    await writebackPhase(['2026-06-01']);

    // Only sodium is revoked. A blanket failure mock misses the data loss
    // when the other samples are deleted but replacements are never saved.
    mockAuthStatus.mockImplementation((type: string) =>
      type === SODIUM ? SHARING_DENIED : SHARING_AUTHORIZED
    );
    mockDeleteObjects.mockImplementation(async (type: string) => {
      if (type === SODIUM) throw new Error('permission revoked');
      return 1;
    });
    mockSavePref.mockClear();
    await expect(writebackPhase(['2026-06-01'])).resolves.toBe(true);
    expect(mockDeleteObjects).not.toHaveBeenCalledWith(
      SODIUM,
      expect.anything()
    );
    expect(mockDeleteObjects).toHaveBeenCalledWith(ENERGY, {
      uuids: ['old-energy'],
    });
    expect(mockSaveCorrelation).toHaveBeenCalledTimes(2);
    const reservations = mockSavePref.mock.calls.filter(
      ([name]) => name === key
    );
    expect(reservations[0][1]).toMatchObject({
      [SODIUM]: ['old-sodium'],
      [ENERGY]: [expect.stringMatching(/^pending:/)],
      [FOOD_CORRELATION]: [expect.stringMatching(/^pending:/)],
    });
    expect(store[key]).toEqual({
      [SODIUM]: ['old-sodium'],
      [ENERGY]: ['obj-energy'],
      [PROTEIN]: ['obj-protein'],
      [FOOD_CORRELATION]: ['corr-1'],
    });

    // The user also removed sodium from the food while it was denied.
    // Restoring permission must still clean up that old UUID.
    mockSummary.mockResolvedValue({ foodEntries: [foodEntry] });
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation).toHaveBeenCalledTimes(2);
    mockAuthStatus.mockReturnValue(SHARING_AUTHORIZED);
    mockDeleteObjects.mockResolvedValue(1);
    await writebackPhase(['2026-06-01']);
    expect(mockDeleteObjects).toHaveBeenCalledWith(SODIUM, {
      uuids: ['old-sodium'],
    });
    expect(store[key]).not.toHaveProperty(SODIUM);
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

    expect(mockSaveCorrelation).not.toHaveBeenCalled();
    expect(store['writebackNutritionUuids:2026-06-01']).toEqual({
      [ENERGY]: ['old-energy'],
      [FOOD_CORRELATION]: ['old-corr'],
    });
    expect(store['writebackNutritionSig:2026-06-01']).toBe('');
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
    expect(mockSaveQuantity).not.toHaveBeenCalled();
    expect(store['writebackHydrationUuids:2026-06-01']).toEqual(['old-water']);
    expect(store['writebackHydrationSig:2026-06-01']).toBe('');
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
  const { loadLastWritebackTime, saveLastWritebackTime } = jest.requireMock(
    '../../../src/services/storage'
  );
  const mockSaveCursor = saveLastWritebackTime as jest.Mock;

  it('retries an untracked day-seven reading once after a final consent read error', async () => {
    const real = jest.requireActual(
      '../../../src/services/healthkit/preferences'
    );

    try {
      await verifyConsentRetry(
        runWriteback,
        real,
        mockLoadPref,
        mockSavePref,
        fetchMeasurementsRange as jest.Mock,
        loadLastWritebackTime,
        mockSaveCursor,
        mockSaveQuantity
      );
    } finally {
      prefs({});
    }
  });
  it('advances the cursor after a completed run', async () => {
    prefs({ writebackNutritionEnabled: true });
    await runWriteback();
    expect(mockSaveCursor).toHaveBeenCalled();
  });

  it('keeps the cursor but recovers other metrics when one retry preference is unreadable', async () => {
    const real = jest.requireActual(
      '../../../src/services/healthkit/preferences'
    );
    const day = '2021-05-01';
    const weight = 'writebackBodyWeightSig:' + day;
    const height = 'writebackBodyHeightSig:' + day;
    const range = fetchMeasurementsRange as jest.Mock;
    await AsyncStorage.clear();
    try {
      mockLoadPref.mockImplementation(real.loadHealthPreference);
      mockSavePref.mockImplementation(real.saveHealthPreference);
      await real.saveHealthPreference('writebackWeightEnabled', true);
      await real.saveHealthPreference('writebackHeightEnabled', true);
      await real.saveHealthPreference(weight, '');
      await real.saveHealthPreference(height, '');
      // Corrupt only Weight after the normal preference check, before recovery.
      range
        .mockImplementationOnce(async () => {
          await real.saveHealthPreference('writebackWeightEnabled', 'invalid');
          return [];
        })
        .mockResolvedValue([]);
      await runWriteback();
      expect(mockSaveCursor).not.toHaveBeenCalled();
      expect(await real.loadHealthPreference(weight)).toBe('');
      expect(await real.loadHealthPreference(height)).toBe('none');

      await real.saveHealthPreference('writebackWeightEnabled', true);
      await runWriteback();
      expect(await real.loadHealthPreference(weight)).toBe('none');
      expect(mockSaveCursor).toHaveBeenCalledTimes(1);
    } finally {
      await AsyncStorage.clear();
      prefs({});
    }
  });

  it('keeps the original record when weight is turned off during a historical fetch', async () => {
    const day = '2021-06-01';
    mockScope = 'wb:owner:';
    const sig = mockScope + 'writebackBodyWeightSig:' + day;
    const ids = mockScope + 'writebackBodyWeightUuids:' + day;
    const real = jest.requireActual(
      '../../../src/services/healthkit/preferences'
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
      expect(mockDeleteObjects).not.toHaveBeenCalled();
      expect(mockSaveQuantity).not.toHaveBeenCalled();
      expect(await real.loadHealthPreference(sig)).toBe('');
      expect(await real.loadHealthPreference(ids)).toEqual(['original']);
      expect(mockSaveCursor).toHaveBeenCalledTimes(1);
    } finally {
      await AsyncStorage.clear();
      mockScope = '';
      prefs({});
    }
  });

  it('retries an interrupted weight replacement outside the capped window without replaying the diary', async () => {
    await AsyncStorage.clear();
    const day = '2021-06-01';
    const key = `@HealthKit:writebackBodyWeightSig:${day}`;
    prefs({ writebackWeightEnabled: true, writebackNutritionEnabled: true });
    mockAuthStatus.mockReturnValue(SHARING_AUTHORIZED);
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

  it('looks for delayed body readings without extending the diary or replaying a successful export', async () => {
    const real = jest.requireActual(
      '../../../src/services/healthkit/preferences'
    );
    const day = '2026-12-23';
    const range = fetchMeasurementsRange as jest.Mock;
    jest.useFakeTimers({ now: new Date(2026, 11, 27, 14) });
    try {
      await AsyncStorage.clear();
      mockLoadPref.mockImplementation(real.loadHealthPreference);
      mockSavePref.mockImplementation(real.saveHealthPreference);
      await real.saveHealthPreference('writebackWeightEnabled', true);
      await real.saveHealthPreference('writebackNutritionEnabled', true);
      range.mockResolvedValue([]);
      await runWriteback();
      expect(mockSaveQuantity).not.toHaveBeenCalled();
      loadLastWritebackTime.mockResolvedValue(new Date().toISOString());
      range.mockResolvedValue([{ entry_date: day, weight: 82.47 }]);
      await runWriteback();
      await runWriteback();
      expect(mockSaveQuantity).toHaveBeenCalledTimes(1);
      expect(mockSaveQuantity).toHaveBeenCalledWith(
        'HKQuantityTypeIdentifierBodyMass',
        'kg',
        82.47,
        new Date(2026, 11, 23, 12),
        new Date(2026, 11, 23, 12),
        expect.any(Object)
      );
      expect(range).toHaveBeenCalledWith('2026-12-20', '2026-12-27');
      expect(range).toHaveBeenCalledTimes(3);
      expect(mockSummary).toHaveBeenCalledTimes(6);
      expect(mockSummary).not.toHaveBeenCalledWith(day);
      expect(mockSaveCursor).toHaveBeenCalledTimes(3);
    } finally {
      loadLastWritebackTime.mockResolvedValue(null);
      jest.useRealTimers();
      await AsyncStorage.clear();
      prefs({});
    }
  });

  it('does not advance the cursor when a native body replacement fails', async () => {
    prefs({ writebackWeightEnabled: true });
    mockAuthStatus.mockReturnValue(SHARING_AUTHORIZED);
    (fetchMeasurementsRange as jest.Mock).mockImplementationOnce(
      async (_start: string, end: string) => [
        { entry_date: addDays(end, -1), weight: 80 },
      ]
    );
    mockSaveQuantity.mockResolvedValueOnce(undefined);
    await runWriteback();
    expect(mockSaveQuantity).toHaveBeenCalled();
    expect(mockSaveCursor).not.toHaveBeenCalled();
  });

  it('retries an older day after tracking fails without repeating successful writes', async () => {
    // A June 5 cursor would exclude June 1 from the next rolling window.
    prefs({ writebackHydrationEnabled: true });
    mockWaterLog.mockResolvedValue([manualLogEntry()]);
    const save = mockSavePref.getMockImplementation()!;
    let fail = true;
    mockSavePref.mockImplementation(async (key: string, value: unknown) => {
      if (fail && key === 'writebackHydrationSig:2026-06-01') {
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
      expect(mockSaveQuantity).toHaveBeenCalled();
      expect(store['writebackHydrationSig:2026-06-01']).toBeFalsy();
      expect(store['writebackHydrationSig:2026-06-02']).toBeTruthy();
      mockSaveQuantity.mockClear();
      await runWriteback();
      expect(mockSaveQuantity).toHaveBeenCalledTimes(1);
      expect(store['writebackHydrationSig:2026-06-01']).toBeTruthy();
      expect(mockSaveCursor).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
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

describe('removeWrittenData', () => {
  const key = '@HealthKit:writebackBodyWeightUuids:2026-06-01';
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
    mockAuthStatus.mockReturnValue(SHARING_AUTHORIZED);
  });
  it('reports partial removal until previously exported workout energy can be deleted', async () => {
    const tracking = '@HealthKit:writebackExerciseKeys:2026-06-01';
    const energy = 'HKQuantityTypeIdentifierActiveEnergyBurned';
    await AsyncStorage.setItem(
      tracking,
      JSON.stringify({ [energy]: ['old-session'] })
    );
    mockAuthStatus.mockImplementation((type: string) =>
      type === energy ? SHARING_DENIED : SHARING_AUTHORIZED
    );
    expect(await removeWrittenData(null)).toEqual({ ok: false });
    expect(await AsyncStorage.getItem(tracking)).not.toBeNull();
    expect(mockDeleteObjects).not.toHaveBeenCalledWith(
      energy,
      expect.anything()
    );
    mockAuthStatus.mockReturnValue(SHARING_AUTHORIZED);
    expect(await removeWrittenData(null)).toEqual({ ok: true });
    expect(mockDeleteObjects).toHaveBeenCalledWith(
      energy,
      expect.objectContaining({
        metadata: expect.objectContaining({ value: 'old-session' }),
      })
    );
    expect(await AsyncStorage.getItem(tracking)).toBeNull();
  });

  it('limits removal to tracked IDs within the day range and leaves switches enabled', async () => {
    expect(
      await removeWrittenData({ from: '2026-06-01', to: '2026-06-01' })
    ).toEqual({ ok: true });
    expect(mockDeleteObjects).toHaveBeenCalledWith(
      'HKQuantityTypeIdentifierBodyMass',
      { uuids: ['mine'] }
    );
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
    const sig = key.replace('Uuids:', 'Sig:');
    await AsyncStorage.setItem(sig, JSON.stringify('last'));
    mockDeleteObjects.mockRejectedValueOnce(new Error('denied'));
    expect(await removeWrittenData(null)).toEqual({ ok: false });
    expect(await AsyncStorage.getItem(key)).not.toBeNull();
    expect(await AsyncStorage.getItem(sig)).toBeNull();
    expect(mockSavePref).toHaveBeenCalledWith('writebackWeightEnabled', false);
  });
  it('does not discard tracked records after write permission is revoked', async () => {
    mockAuthStatus.mockReturnValue(SHARING_DENIED);
    expect(await removeWrittenData(null)).toEqual({ ok: false });
    expect(await AsyncStorage.getItem(key)).not.toBeNull();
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

it('skips nutrition with old child handles without claiming the old batch', async () => {
  const key = '@HealthKit:writebackNutritionUuids:2026-06-01';
  prefs({ writebackNutritionEnabled: true });
  await AsyncStorage.setItem(key, JSON.stringify({ [ENERGY]: ['earlier'] }));
  try {
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation).not.toHaveBeenCalled();
    expect(mockDeleteObjects).not.toHaveBeenCalled();
    await AsyncStorage.setItem(key, '{}');
    await writebackPhase(['2026-06-01']);
    expect(mockSaveCorrelation).toHaveBeenCalledTimes(1);
  } finally {
    await AsyncStorage.removeItem(key);
  }
});
it('reserves the whole water batch until the last UUID is durable', async () => {
  prefs({ writebackHydrationEnabled: true });
  mockSummary.mockResolvedValue({ foodEntries: [], waterIntake: 500 });
  mockWaterLog.mockResolvedValue([manualLogEntry()]);
  mockSaveQuantity.mockImplementationOnce(async () => {
    (saveHealthPreference as jest.Mock).mockRejectedValueOnce(
      new Error('full')
    );
    return { uuid: 'lost-water' };
  });
  await writebackPhase(['2026-06-01']);
  const marker = mockSaveQuantity.mock.calls[0][5].SparkyWritebackAttempt;
  expect(store['writebackHydrationUuids:2026-06-01']).toEqual([
    'pending:' + marker,
  ]);
  expect(store['writebackHydrationSig:2026-06-01']).toBe('');
  await writebackPhase(['2026-06-01']);
  expect(mockDeleteObjects).toHaveBeenCalledWith(
    'HKQuantityTypeIdentifierDietaryWater',
    { metadata: { withMetadataKey: 'SparkyWritebackAttempt', value: marker } }
  );
  expect(store['writebackHydrationUuids:2026-06-01']).toEqual(['water-1']);
});
