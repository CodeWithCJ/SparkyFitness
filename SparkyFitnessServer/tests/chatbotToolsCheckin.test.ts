import { vi, beforeEach, describe, expect, it } from 'vitest';
import { todayInZone, moodValueToTag } from '@workspace/shared';
import { z } from 'zod';
import { buildCheckinTools } from '../ai/tools/checkinTools.js';
import { manageCheckinInput } from '../ai/tools/schemas/checkin.js';
import measurementService from '../services/measurementService.js';
import preferenceService from '../services/preferenceService.js';
import moodRepository, {
  type LegacyMoodEntryRow,
  type MoodEntryRow,
} from '../models/moodRepository.js';
import fastingRepository, {
  type FastingLogRow,
} from '../models/fastingRepository.js';
import sleepRepository from '../models/sleepRepository.js';
import * as oralCareService from '../services/oralCareService.js';
import {
  latestImmunizationDays,
  listImmunizations,
} from '../models/immunizationRepository.js';
import * as bloodPressureService from '../services/bloodPressureService.js';
import type { PoolClient } from 'pg';
import { toolOpts } from './helpers/toolExecutionOptions.js';
import { CustomCategoryExistsError } from '../utils/errors.js';

function moodRow(overrides: Partial<MoodEntryRow> = {}): MoodEntryRow {
  return {
    id: 'mood-1',
    user_id: 'user-1',
    mood_value: 50,
    energy_value: null,
    focus_value: null,
    mood_tags: [],
    notes: null,
    entry_date: '2026-06-01',
    entry_timestamp: new Date('2026-06-01T12:00:00Z'),
    source: 'manual',
    created_at: new Date('2026-06-01T12:00:00Z'),
    updated_at: new Date('2026-06-01T12:00:00Z'),
    ...overrides,
  };
}

// log_mood stamps a check-in for another day at local noon (UTC in these tests).
const NOON_JUNE_1 = new Date('2026-06-01T12:00:00.000Z');

// getLegacyMoodEntryForDate only ever returns rows that carry a mood.
function legacyRow(
  overrides: Partial<LegacyMoodEntryRow> = {}
): LegacyMoodEntryRow {
  return { ...moodRow(), mood_value: 50, ...overrides };
}

vi.mock('../services/measurementService', () => ({
  default: {
    upsertCheckInMeasurements: vi.fn(),
    getCheckInMeasurements: vi.fn(),
    getCheckInMeasurementsByDateRange: vi.fn(),
    getCustomCategories: vi.fn(),
    createCustomCategory: vi.fn(),
    upsertCustomMeasurementEntry: vi.fn(),
    getCustomMeasurementEntriesByDate: vi.fn(),
    getCustomMeasurementEntriesByDateRange: vi.fn(),
    processSleepEntry: vi.fn(),
  },
}));
vi.mock('../services/preferenceService', () => ({
  default: {
    getUserPreferences: vi.fn(),
  },
}));
vi.mock('../models/moodRepository', async (importOriginal) => ({
  // hasMoodContent is a pure named export; keep the real one.
  ...(await importOriginal<typeof import('../models/moodRepository.js')>()),
  default: {
    createCheckin: vi.fn(),
    getCheckinsForDate: vi.fn(),
    getLegacyMoodEntryForDate: vi.fn(),
  },
}));
vi.mock('../models/fastingRepository', () => ({
  default: {
    createFastingLog: vi.fn(),
    createManualFast: vi.fn(),
    updateFast: vi.fn(),
    lockFast: vi.fn(),
    hasOverlappingFast: vi.fn(async () => false),
    withUserLock: vi.fn(
      async (_userId: string, fn: (client: unknown) => unknown) => fn(LOCKED)
    ),
    getFastingHistory: vi.fn(),
    deleteFastingLog: vi.fn(),
    getCurrentFast: vi.fn(),
    getFastingLogsOverlappingDay: vi.fn(),
  },
}));
// get_fasting_status falls back to the auto-calculated fast, which reads
// fasting preferences and food entries from the database.
vi.mock('../services/fastingAutoCalculationService', () => ({
  default: {
    getCurrentAutoFast: vi.fn(async () => null),
  },
}));
vi.mock('../models/sleepRepository', () => ({
  default: {
    getSleepEntriesByUserIdAndDateRange: vi.fn(),
  },
}));
vi.mock('../models/immunizationRepository.js', () => ({
  listImmunizations: vi.fn(),
  latestImmunizationDays: vi.fn(),
}));
vi.mock('../services/oralCareService', () => ({
  MAX_HISTORY_DAYS: 366,
  getHistory: vi.fn(),
}));
vi.mock('../services/bloodPressureService', () => ({
  logBloodPressure: vi.fn(),
  getBloodPressureRange: vi.fn(),
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const opts = toolOpts;
const DB_ERROR_TEXT =
  'Error [DB_ERROR]: A database error occurred.\n\nSuggestion: Do NOT retry the same call — it will fail the same way. Tell the user what failed and stop.';

let tools: ReturnType<typeof buildCheckinTools>;

function mockEmptyDiary() {
  vi.mocked(measurementService.getCheckInMeasurements).mockResolvedValue({});
  vi.mocked(
    measurementService.getCheckInMeasurementsByDateRange
  ).mockResolvedValue([]);
  vi.mocked(moodRepository.getCheckinsForDate).mockResolvedValue([]);
  vi.mocked(moodRepository.getLegacyMoodEntryForDate).mockResolvedValue(
    undefined
  );
  vi.mocked(
    sleepRepository.getSleepEntriesByUserIdAndDateRange
  ).mockResolvedValue([]);
  vi.mocked(fastingRepository.getFastingLogsOverlappingDay).mockResolvedValue(
    []
  );
  vi.mocked(
    measurementService.getCustomMeasurementEntriesByDate
  ).mockResolvedValue([]);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({});
  tools = buildCheckinTools('user-1', 'UTC');
});

describe('get_custom_metrics_history', () => {
  it('returns custom-only days with category metadata and source dates', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue([
      {
        id: 'custom-1',
        category_id: 'category-1',
        value: 82,
        entry_date: '2026-06-02',
        entry_timestamp: '2026-06-02T07:30:00.000Z',
        custom_categories: {
          id: 'category-1',
          name: 'Abdomen',
          measurement_type: 'cm',
          data_type: 'numeric',
        },
      },
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'get_custom_metrics_history',
        start_date: '2026-06-01',
        end_date: '2026-06-03',
      },
      opts
    );

    expect(result).toContain('Custom Metrics History');
    expect(result).toContain('Abdomen');
    expect(result).toContain('2026-06-02');
    expect(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).toHaveBeenCalledWith('user-1', 'user-1', '2026-06-01', '2026-06-03');
  });
});

describe('log_biometrics', () => {
  it('converts explicit units to kg/cm for storage and echoes the input units', async () => {
    vi.mocked(measurementService.upsertCheckInMeasurements).mockResolvedValue({
      id: 'ci-1',
    });

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_biometrics',
        entry_date: '2026-06-01',
        weight: 180,
        weight_unit: 'lbs',
        waist: 32,
        measurements_unit: 'in',
        steps: 9000,
      },
      opts
    );

    expect(result).toBe(
      '✅ Biometrics logged for 2026-06-01 (weight: 180lbs, steps: 9000, waist: 32in).'
    );
    expect(measurementService.upsertCheckInMeasurements).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-06-01',
      {
        weight: 180 * 0.45359237,
        waist: 32 * 2.54,
        steps: 9000,
      }
    );
  });

  it('stores smart-scale composition, converting masses by weight_unit', async () => {
    vi.mocked(measurementService.upsertCheckInMeasurements).mockResolvedValue({
      id: 'ci-1',
    });

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_biometrics',
        entry_date: '2026-06-01',
        muscle_mass: 80,
        bone_mass: 8,
        body_water: 55.4,
        weight_unit: 'lbs',
      },
      opts
    );

    expect(result).toBe(
      '✅ Biometrics logged for 2026-06-01 (muscle mass: 80lbs, bone mass: 8lbs, body water: 55.4%).'
    );
    expect(measurementService.upsertCheckInMeasurements).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-06-01',
      {
        muscle_mass_kg: 80 * 0.45359237,
        bone_mass_kg: 8 * 0.45359237,
        // A percentage is never unit-converted.
        body_water_percentage: 55.4,
      }
    );
  });

  it('defaults smart-scale masses to kg when no weight_unit is given', async () => {
    vi.mocked(measurementService.upsertCheckInMeasurements).mockResolvedValue({
      id: 'ci-1',
    });

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_biometrics',
        entry_date: '2026-06-01',
        muscle_mass: 34.2,
        bone_mass: 3.1,
      },
      opts
    );

    expect(result).toBe(
      '✅ Biometrics logged for 2026-06-01 (muscle mass: 34.2kg, bone mass: 3.1kg).'
    );
    expect(measurementService.upsertCheckInMeasurements).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-06-01',
      { muscle_mass_kg: 34.2, bone_mass_kg: 3.1 }
    );
  });

  it("converts the 'lb' and 'ft' alias units for storage", async () => {
    vi.mocked(measurementService.upsertCheckInMeasurements).mockResolvedValue({
      id: 'ci-1',
    });

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_biometrics',
        entry_date: '2026-06-01',
        weight: 150,
        weight_unit: 'lb',
        height: 6,
        height_unit: 'ft',
      },
      opts
    );

    expect(result).toBe(
      '✅ Biometrics logged for 2026-06-01 (weight: 150lb, height: 6ft).'
    );
    expect(measurementService.upsertCheckInMeasurements).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-06-01',
      {
        weight: 150 * 0.45359237,
        height: 6 * 30.48,
      }
    );
  });

  it("falls back to the user's preferred units for both conversion and text", async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      default_weight_unit: 'lbs',
    });
    vi.mocked(measurementService.upsertCheckInMeasurements).mockResolvedValue({
      id: 'ci-1',
    });

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'log_biometrics', entry_date: '2026-06-01', weight: 180 },
      opts
    );

    // The value is interpreted as lbs (the user's preference), so the text has
    // to say lbs. Reporting 'kg' here told the user a unit that was never used.
    expect(result).toBe(
      '✅ Biometrics logged for 2026-06-01 (weight: 180lbs).'
    );
    expect(measurementService.upsertCheckInMeasurements).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-06-01',
      { weight: 180 * 0.45359237 }
    );
  });

  it("reports 'no changes' when no measurements are provided", async () => {
    vi.mocked(measurementService.upsertCheckInMeasurements).mockResolvedValue(
      null
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'log_biometrics', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe('✅ Biometrics logged for 2026-06-01 (no changes).');
    expect(measurementService.upsertCheckInMeasurements).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-06-01',
      {}
    );
  });

  it('rejects an unknown weight unit', async () => {
    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_biometrics',
        entry_date: '2026-06-01',
        weight: 80,
        weight_unit: 'stone',
      } as any,
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: weight_unit: Invalid option: expected one of "kg"|"lbs"|"lb"|"g"'
    );
  });
});

describe('log_custom_metric', () => {
  it('does not log to a hidden category', async () => {
    vi.mocked(measurementService.getCustomCategories).mockResolvedValue([
      { id: 'c1', name: 'Waist', is_archived: true },
    ]);
    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_custom_metric',
        category_name: 'Waist',
        value: 80,
        entry_date: '2026-06-01',
      },
      opts
    );
    expect(result).toContain('Error [VALIDATION]');
    expect(
      measurementService.upsertCustomMeasurementEntry
    ).not.toHaveBeenCalled();
  });

  it('logs against a case-insensitively matched category', async () => {
    vi.mocked(measurementService.getCustomCategories).mockResolvedValue([
      {
        id: 'c1',
        name: 'Blood Pressure',
        measurement_type: 'mmHg',
        frequency: 'Daily',
      },
    ]);
    vi.mocked(
      measurementService.upsertCustomMeasurementEntry
    ).mockResolvedValue({ id: 'm1' });

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_custom_metric',
        category_name: 'blood pressure',
        value: 120,
        unit: 'mmHg',
        entry_date: '2026-06-01',
      },
      opts
    );

    expect(result).toBe(
      '✅ Custom metric "blood pressure" logged: 120 mmHg on 2026-06-01.'
    );
    expect(
      measurementService.upsertCustomMeasurementEntry
    ).toHaveBeenCalledWith('user-1', 'user-1', {
      category_id: 'c1',
      value: '120',
      entry_date: '2026-06-01',
      notes: undefined,
    });
  });

  it('logs custom metric successfully for non-daily frequency category', async () => {
    vi.mocked(measurementService.getCustomCategories).mockResolvedValue([
      {
        id: 'c2',
        name: 'Blood Pressure Systolic',
        frequency: 'Unlimited',
      },
    ]);
    vi.mocked(
      measurementService.upsertCustomMeasurementEntry
    ).mockResolvedValue({ id: 'm2' });

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_custom_metric',
        category_name: 'Blood Pressure Systolic',
        value: 118,
        unit: 'mmHg',
        entry_date: '2026-08-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Custom metric "Blood Pressure Systolic" logged: 118 mmHg on 2026-08-10.'
    );
    expect(
      measurementService.upsertCustomMeasurementEntry
    ).toHaveBeenCalledWith('user-1', 'user-1', {
      category_id: 'c2',
      value: '118',
      entry_date: '2026-08-10',
      notes: undefined,
    });
  });

  it('asks for create_category when the category does not exist', async () => {
    vi.mocked(measurementService.getCustomCategories).mockResolvedValue([]);

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_custom_metric',
        category_name: 'Hydration',
        value: 5,
        entry_date: '2026-06-01',
      },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: Category "Hydration" not found. Create it first using the create_category action.'
    );
    expect(
      measurementService.upsertCustomMeasurementEntry
    ).not.toHaveBeenCalled();
  });
});

describe('list_categories / create_category', () => {
  it('lists categories sorted by name', async () => {
    vi.mocked(measurementService.getCustomCategories).mockResolvedValue([
      { id: 'c2', name: 'Steps Goal', measurement_type: 'steps' },
      { id: 'c3', name: 'Waist', measurement_type: 'cm', is_archived: true },
      { id: 'c1', name: 'Blood Pressure', measurement_type: 'mmHg' },
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_categories' },
      opts
    );

    expect(result).toBe(
      '# Custom Measurement Categories\n\n' +
        '**Blood Pressure**\n  ID: c1\n\n' +
        '**Steps Goal**\n  ID: c2'
    );
    expect(measurementService.getCustomCategories).toHaveBeenCalledWith(
      'user-1',
      'user-1'
    );
  });

  it('creates a category with MCP defaults', async () => {
    vi.mocked(measurementService.createCustomCategory).mockResolvedValue({
      id: 'c9',
    });

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'create_category', category_name: 'Hydration', unit: 'ml' },
      opts
    );

    expect(result).toBe(
      '✅ Category "Hydration" created with measurement type "ml".'
    );
    expect(measurementService.createCustomCategory).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      {
        name: 'Hydration',
        measurement_type: 'ml',
        data_type: 'numeric',
        frequency: 'Daily',
      }
    );
  });

  it('reports a category name the user already has', async () => {
    vi.mocked(measurementService.createCustomCategory).mockRejectedValue(
      new CustomCategoryExistsError('Hydration')
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'create_category', category_name: 'Hydration' },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: A category named "Hydration" already exists.'
    );
  });

  it('creates a unit-less category', async () => {
    vi.mocked(measurementService.createCustomCategory).mockResolvedValue({
      id: 'c9',
    });

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'create_category', category_name: 'Meditation' },
      opts
    );

    expect(result).toBe('✅ Category "Meditation" created.');
    expect(measurementService.createCustomCategory).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      {
        name: 'Meditation',
        measurement_type: 'unit',
        data_type: 'numeric',
        frequency: 'Daily',
      }
    );
  });
});

describe('log_mood', () => {
  it('creates a check-in and echoes the time and notes', async () => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({ mood_value: 80, notes: 'Feeling good' })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_mood',
        mood_value: 8,
        notes: 'Feeling good',
        entry_date: '2026-06-01',
      },
      opts
    );

    // Spoken as 8/10, stored on the 10-100 scale the column holds.
    expect(result).toBe(
      '✅ Check-in logged for 2026-06-01 at 12:00: 8/10 — Feeling good.'
    );
    expect(moodRepository.createCheckin).toHaveBeenCalledWith('user-1', {
      moodValue: 80,
      notes: 'Feeling good',
      moodTags: null,
      energyValue: undefined,
      focusValue: undefined,
      entryDate: '2026-06-01',
      entryTimestamp: NOON_JUNE_1,
    });
  });

  it('logs energy and focus alongside mood', async () => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({
        mood_value: 80,
        energy_value: 4,
        focus_value: 2,
        notes: 'Feeling good',
      })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_mood',
        mood_value: 8,
        energy_value: 4,
        focus_value: 2,
        notes: 'Feeling good',
        entry_date: '2026-06-01',
      },
      opts
    );

    expect(result).toBe(
      '✅ Check-in logged for 2026-06-01 at 12:00: 8/10, energy 4/5, focus 2/5 — Feeling good.'
    );
    expect(moodRepository.createCheckin).toHaveBeenCalledWith('user-1', {
      moodValue: 80,
      notes: 'Feeling good',
      moodTags: null,
      energyValue: 4,
      focusValue: 2,
      entryDate: '2026-06-01',
      entryTimestamp: NOON_JUNE_1,
    });
  });

  it('creates a second check-in for the same day instead of updating', async () => {
    vi.mocked(moodRepository.createCheckin)
      .mockResolvedValueOnce(
        moodRow({
          id: 'mood-1',
          mood_value: 80,
          entry_timestamp: new Date('2026-06-01T08:05:00Z'),
        })
      )
      .mockResolvedValueOnce(
        moodRow({
          id: 'mood-2',
          mood_value: 40,
          entry_timestamp: new Date('2026-06-01T17:30:00Z'),
        })
      );

    const first = await tools.sparky_manage_checkin.execute!(
      { action: 'log_mood', mood_value: 8, entry_date: '2026-06-01' },
      opts
    );
    const second = await tools.sparky_manage_checkin.execute!(
      { action: 'log_mood', mood_value: 4, entry_date: '2026-06-01' },
      opts
    );

    expect(moodRepository.createCheckin).toHaveBeenCalledTimes(2);
    expect(first).toBe('✅ Check-in logged for 2026-06-01 at 08:05: 8/10.');
    expect(second).toBe('✅ Check-in logged for 2026-06-01 at 17:30: 4/10.');
  });

  it('renders the time in the user timezone', async () => {
    const nyTools = buildCheckinTools('user-1', 'America/New_York');
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({
        mood_value: 80,
        entry_timestamp: new Date('2026-06-01T13:05:00Z'),
      })
    );

    const result = await nyTools.sparky_manage_checkin.execute!(
      { action: 'log_mood', mood_value: 8, entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe('✅ Check-in logged for 2026-06-01 at 09:05: 8/10.');
  });

  it('logs energy alone as a check-in with no mood', async () => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({ mood_value: null, energy_value: 2 })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'log_mood', energy_value: 2, entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '✅ Check-in logged for 2026-06-01 at 12:00: energy 2/5.'
    );
    const input = vi.mocked(moodRepository.createCheckin).mock.calls[0]![1];
    expect(input.moodValue).toBeNull();
    expect(input.energyValue).toBe(2);
  });

  it('rejects an empty log_mood call without touching the repository', async () => {
    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'log_mood', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: A check-in needs at least one of mood, energy, focus, notes or tags.'
    );
    expect(moodRepository.createCheckin).not.toHaveBeenCalled();
  });

  it('stores whitespace-only notes as null so no line ends in a dangling dash', async () => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({ mood_value: 80, notes: null })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_mood',
        mood_value: 8,
        notes: '   ',
        entry_date: '2026-06-01',
      },
      opts
    );

    expect(
      vi.mocked(moodRepository.createCheckin).mock.calls[0]![1].notes
    ).toBeNull();
    expect(result).toBe('✅ Check-in logged for 2026-06-01 at 12:00: 8/10.');

    mockEmptyDiary();
    vi.mocked(moodRepository.getCheckinsForDate).mockResolvedValue([
      moodRow({ mood_value: 80, notes: null }),
    ]);
    const diary = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );
    expect(diary).toContain('- 12:00 8/10\n');
  });

  it('renders a notes-only diary line and keeps a note that starts with a dash', async () => {
    mockEmptyDiary();
    vi.mocked(moodRepository.getCheckinsForDate).mockResolvedValue([
      moodRow({ mood_value: null, notes: 'Anxious today' }),
      moodRow({
        mood_value: null,
        notes: '— odd start',
        entry_timestamp: new Date('2026-06-01T13:00:00Z'),
      }),
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toContain(
      '- 12:00 — Anxious today\n- 13:00 — — odd start\n'
    );
  });

  it('rejects whitespace-only notes with no other field', async () => {
    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'log_mood', notes: '   ', entry_date: '2026-06-01' },
      opts
    );

    expect(String(result)).toContain(
      'at least one of mood, energy, focus, notes or tags'
    );
    expect(moodRepository.createCheckin).not.toHaveBeenCalled();
  });

  it('rejects an energy_value outside 1-5 without touching the repository', async () => {
    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_mood',
        mood_value: 8,
        energy_value: 6,
        entry_date: '2026-06-01',
      },
      opts
    );

    expect(String(result)).toContain('Error');
    expect(String(result)).toContain('energy_value');
    expect(moodRepository.createCheckin).not.toHaveBeenCalled();
  });

  it('infers log_mood from energy_value when no action is given', async () => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({ mood_value: 70, energy_value: 3 })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { energy_value: 3, mood_value: 7, entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '✅ Check-in logged for 2026-06-01 at 12:00: 7/10, energy 3/5.'
    );
    expect(moodRepository.createCheckin).toHaveBeenCalled();
  });

  it('infers log_mood from focus_value alone when no action is given', async () => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({ mood_value: null, focus_value: 3 })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { focus_value: 3, entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '✅ Check-in logged for 2026-06-01 at 12:00: focus 3/5.'
    );
  });

  it('logs mood without notes', async () => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({ mood_value: 50 })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'log_mood', mood_value: 5, entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe('✅ Check-in logged for 2026-06-01 at 12:00: 5/10.');
    expect(moodRepository.createCheckin).toHaveBeenCalledWith('user-1', {
      moodValue: 50,
      notes: null,
      moodTags: null,
      energyValue: undefined,
      focusValue: undefined,
      entryDate: '2026-06-01',
      entryTimestamp: NOON_JUNE_1,
    });
  });

  it("defaults to today's date and the current time if entry_date is omitted", async () => {
    const now = new Date('2026-06-01T15:20:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'], now });
    try {
      vi.mocked(moodRepository.createCheckin).mockResolvedValue(
        moodRow({ mood_value: 80 })
      );

      const today = todayInZone('UTC');
      const result = await tools.sparky_manage_checkin.execute!(
        { action: 'log_mood', mood_value: 8 },
        opts
      );

      expect(result).toBe(`✅ Check-in logged for ${today} at 12:00: 8/10.`);
      const input = vi.mocked(moodRepository.createCheckin).mock.calls[0]![1];
      expect(input.entryDate).toBe('2026-06-01');
      expect(input.entryTimestamp).toEqual(now);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stamps a check-in for another day at local noon in the user timezone', async () => {
    const nyTools = buildCheckinTools('user-1', 'America/New_York');
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(moodRow());

    await nyTools.sparky_manage_checkin.execute!(
      { action: 'log_mood', energy_value: 3, entry_date: '2026-06-01' },
      opts
    );

    expect(
      vi.mocked(moodRepository.createCheckin).mock.calls[0]![1].entryTimestamp
    ).toEqual(new Date('2026-06-01T16:00:00.000Z'));
  });

  // The reported bug: the tool validated 1-10 and stored it verbatim into a
  // 10-100 column. The `sad` band runs to 15, so all ten scores landed in it
  // and every mood logged through chat read back as Sad.
  it.each([
    [1, 'sad'],
    [4, 'neutral'],
    [5, 'thoughtful'],
    [8, 'happy'],
    [10, 'excited'],
  ])('stores a score of %i in the %s band', async (score, band) => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(moodRow());

    await tools.sparky_manage_checkin.execute!(
      { action: 'log_mood', mood_value: score, entry_date: '2026-06-01' },
      opts
    );

    const stored = vi.mocked(moodRepository.createCheckin).mock.calls[0]![1]
      .moodValue as number;
    expect(moodValueToTag(stored)).toBe(band);
  });
});

const FAST_ID = '11111111-1111-4111-8111-111111111111';

function fastRow(overrides: Partial<FastingLogRow> = {}): FastingLogRow {
  return {
    id: 'f1',
    user_id: 'user-1',
    start_time: new Date('2026-06-01T20:00:00Z'),
    end_time: new Date('2026-06-02T12:00:00Z'),
    target_end_time: null,
    duration_minutes: 960,
    fasting_type: '16:8',
    status: 'COMPLETED',
    client_id: null,
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

const run = (input: Record<string, unknown>, tz = 'UTC') =>
  buildCheckinTools('user-1', tz).sparky_manage_checkin.execute!(
    input as never,
    opts
  );

describe('log_fasting', () => {
  it('creates an active fast without a follow-up update', async () => {
    vi.mocked(fastingRepository.createFastingLog).mockResolvedValue({
      id: 'f1',
      user_id: 'user-1',
      start_time: '2026-06-01T20:00:00Z',
      end_time: null,
      target_end_time: null,
      duration_minutes: null,
      fasting_type: null,
      status: 'ACTIVE',
      client_id: null,
      created_at: null,
      updated_at: null,
    });

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'log_fasting', start_time: '2026-06-01T20:00:00Z' },
      opts
    );

    expect(result).toBe('✅ Fasting window logged (ACTIVE).');
    expect(fastingRepository.createFastingLog).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01T20:00:00.000Z',
      null,
      null
    );
    expect(fastingRepository.updateFast).not.toHaveBeenCalled();
  });

  it('saves a completed window with its duration', async () => {
    vi.mocked(fastingRepository.createManualFast).mockResolvedValue(fastRow());

    const result = await run({
      action: 'log_fasting',
      start_time: '2026-06-01T20:00:00-03:00',
      end_time: '2026-06-02T12:30:00-03:00',
      fasting_status: 'COMPLETED',
      fasting_type: '16:8',
    });

    expect(result).toBe(
      '✅ Fasting window logged (COMPLETED) — 16:8, 16h 30m.'
    );
    expect(fastingRepository.createManualFast).toHaveBeenCalledWith('user-1', {
      startTime: '2026-06-01T23:00:00.000Z',
      endTime: '2026-06-02T15:30:00.000Z',
      targetEndTime: null,
      durationMinutes: 990,
      fastingType: '16:8',
    });
    expect(fastingRepository.createFastingLog).not.toHaveBeenCalled();
  });

  it("reads times without an offset in the user's timezone", async () => {
    vi.mocked(fastingRepository.createManualFast).mockResolvedValue(fastRow());
    await run(
      {
        action: 'log_fasting',
        start_time: '2026-06-01T20:00:00',
        end_time: '2026-06-02T15:00:00Z',
        fasting_status: 'COMPLETED',
      },
      'America/Argentina/Cordoba'
    );
    expect(fastingRepository.createManualFast).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        startTime: '2026-06-01T23:00:00.000Z',
        durationMinutes: 960,
      })
    );
  });

  it('keeps seconds on offset-free local times to match the explicit offset', async () => {
    vi.mocked(fastingRepository.createManualFast).mockResolvedValue(fastRow());
    await run(
      {
        action: 'log_fasting',
        start_time: '2026-06-01T20:00:59',
        end_time: '2026-06-02T15:00:00Z',
        fasting_status: 'COMPLETED',
      },
      'America/Argentina/Cordoba'
    );
    await run(
      {
        action: 'log_fasting',
        start_time: '2026-06-01T20:00:59-03:00',
        end_time: '2026-06-02T15:00:00Z',
        fasting_status: 'COMPLETED',
      },
      'America/Argentina/Cordoba'
    );
    const [localCall, offsetCall] = vi.mocked(
      fastingRepository.createManualFast
    ).mock.calls;
    expect(localCall![1]).toMatchObject({
      startTime: '2026-06-01T23:00:59.000Z',
      durationMinutes: 959,
    });
    expect(localCall![1]).toEqual(offsetCall![1]);
  });

  it('keeps fractional seconds and accepts +hhmm and space separators', async () => {
    vi.mocked(fastingRepository.createManualFast).mockResolvedValue(fastRow());
    await run(
      {
        action: 'log_fasting',
        start_time: '2026-06-01 20:00:59.250',
        end_time: '2026-06-02T12:00:00-0300',
      },
      'America/Argentina/Cordoba'
    );
    expect(fastingRepository.createManualFast).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        startTime: '2026-06-01T23:00:59.250Z',
        endTime: '2026-06-02T15:00:00.000Z',
        durationMinutes: 959,
      })
    );
  });

  it('treats end_time without fasting_status as COMPLETED', async () => {
    vi.mocked(fastingRepository.createManualFast).mockResolvedValue(fastRow());
    const result = await run({
      action: 'log_fasting',
      start_time: '2026-06-01T20:00:00Z',
      end_time: '2026-06-02T12:00:00Z',
    });
    expect(result).toBe('✅ Fasting window logged (COMPLETED), 16h 0m.');
    expect(fastingRepository.createManualFast).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        startTime: '2026-06-01T20:00:00.000Z',
        endTime: '2026-06-02T12:00:00.000Z',
        durationMinutes: 960,
      })
    );
    expect(fastingRepository.createFastingLog).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'ACTIVE with end_time',
      input: {
        start_time: '2026-06-01T20:00:00Z',
        end_time: '2026-06-02T12:00:00Z',
        fasting_status: 'ACTIVE',
      },
    },
    {
      label: 'COMPLETED without end_time',
      input: {
        start_time: '2026-06-01T20:00:00Z',
        fasting_status: 'COMPLETED',
      },
    },
    {
      label: 'COMPLETED with empty end_time',
      input: {
        start_time: '2026-06-01T20:00:00Z',
        end_time: '',
        fasting_status: 'COMPLETED',
      },
    },
  ])('refuses $label without writing', async ({ input }) => {
    expect(await run({ action: 'log_fasting', ...input })).toContain(
      'VALIDATION'
    );
    expect(fastingRepository.createManualFast).not.toHaveBeenCalled();
    expect(fastingRepository.createFastingLog).not.toHaveBeenCalled();
  });

  it('keeps the duration of a cancelled window', async () => {
    vi.mocked(fastingRepository.createFastingLog).mockResolvedValue(fastRow());
    await run({
      action: 'log_fasting',
      start_time: '2026-06-01T20:00:00Z',
      end_time: '2026-06-01T22:00:00Z',
      fasting_status: 'CANCELLED',
    });
    expect(fastingRepository.updateFast).toHaveBeenCalledWith(
      'f1',
      'user-1',
      {
        end_time: '2026-06-01T22:00:00.000Z',
        duration_minutes: 120,
        status: 'CANCELLED',
      },
      LOCKED
    );
  });

  it('refuses a window that overlaps another fast', async () => {
    vi.mocked(fastingRepository.createManualFast).mockResolvedValue(null);
    expect(
      await run({
        action: 'log_fasting',
        start_time: '2026-06-01T20:00:00Z',
        end_time: '2026-06-02T12:00:00Z',
        fasting_status: 'COMPLETED',
      })
    ).toContain('overlaps another fast');
  });

  it.each([
    ['nonsense', '2026-06-02T12:00:00Z', 'start_time must be'],
    ['2026-06-01T20:00:00Z', 'nonsense', 'end_time must be an ISO'],
    ['2026-02-30T10:00:00Z', '2026-06-02T12:00:00Z', 'start_time must be'],
    ['2026-02-30T10:00:00', '2026-06-02T12:00:00Z', 'start_time must be'],
    ['2026-06-01T29:75:00', '2026-06-02T12:00:00Z', 'start_time must be'],
    ['2026-06-01', '2026-06-02T12:00:00Z', 'start_time must be'],
    ['2026-06-01Txx:30:00', '2026-06-02T12:00:00Z', 'start_time must be'],
    ['2026-06-01T20:00:00Z', '2026-02-30T12:00:00Z', 'end_time must be an ISO'],
    ['2026-06-01T20:00:00Z', '2026-06-02T29:75:00', 'end_time must be an ISO'],
    ['2026-06-01T20:00:00Z', '2026-06-02', 'end_time must be an ISO'],
    ['2026-06-01T20:00:00Z', '2026-06-02Txx:30:00', 'end_time must be an ISO'],
    ['2026-06-02T12:00:00Z', '2026-06-01T20:00:00Z', 'after start_time'],
    ['2026-06-01T20:00:00Z', '2999-06-02T12:00:00Z', 'in the future'],
  ])('writes nothing for %s to %s', async (start_time, end_time, message) => {
    expect(
      await run({
        action: 'log_fasting',
        start_time,
        end_time,
        fasting_status: 'COMPLETED',
      })
    ).toContain(message);
    expect(fastingRepository.createManualFast).not.toHaveBeenCalled();
    expect(fastingRepository.createFastingLog).not.toHaveBeenCalled();
  });
});

describe('list_fasting', () => {
  it('lists fasts with their IDs and says when more follow', async () => {
    vi.mocked(fastingRepository.getFastingHistory).mockResolvedValue([
      fastRow({ id: FAST_ID }),
      fastRow({ id: 'f2' }),
    ]);
    expect(await run({ action: 'list_fasting', limit: 1 })).toBe(
      `# Fasts\n\n- COMPLETED (16:8): 2026-06-01 20:00 → 2026-06-02 12:00, 16h 0m [id: ${FAST_ID}]\n\nMore fasts: call again with offset=1.`
    );
    expect(fastingRepository.getFastingHistory).toHaveBeenCalledWith(
      'user-1',
      2,
      0
    );
  });

  it('says when there are none', async () => {
    vi.mocked(fastingRepository.getFastingHistory).mockResolvedValue([]);
    expect(await run({ action: 'list_fasting' })).toBe('No fasts found.');
  });
});

// Stands for the client that holds the lock.
const LOCKED = {} as PoolClient;

describe('update_fasting', () => {
  it('recalculates the duration when a time changes', async () => {
    vi.mocked(fastingRepository.lockFast).mockResolvedValue(fastRow());
    vi.mocked(fastingRepository.updateFast).mockResolvedValue(
      fastRow({
        end_time: new Date('2026-06-02T10:00:00Z'),
        duration_minutes: 840,
      })
    );
    expect(
      await run({
        action: 'update_fasting',
        fast_id: FAST_ID,
        end_time: '2026-06-02T10:00:00Z',
      })
    ).toBe(
      '✅ Fast updated: COMPLETED (16:8): 2026-06-01 20:00 → 2026-06-02 10:00, 14h 0m.'
    );
    expect(fastingRepository.updateFast).toHaveBeenCalledWith(
      FAST_ID,
      'user-1',
      { end_time: '2026-06-02T10:00:00.000Z', duration_minutes: 840 },
      LOCKED
    );
  });

  it('completes an active fast when it gets an end time', async () => {
    vi.mocked(fastingRepository.lockFast).mockResolvedValue(
      fastRow({ status: 'ACTIVE', end_time: null, duration_minutes: null })
    );
    vi.mocked(fastingRepository.updateFast).mockResolvedValue(fastRow());
    await run({
      action: 'update_fasting',
      fast_id: FAST_ID,
      end_time: '2026-06-02T12:00:00Z',
    });
    expect(fastingRepository.updateFast).toHaveBeenCalledWith(
      FAST_ID,
      'user-1',
      {
        end_time: '2026-06-02T12:00:00.000Z',
        duration_minutes: 960,
        status: 'COMPLETED',
      },
      LOCKED
    );
  });

  it.each([
    [
      { fasting_status: 'COMPLETED' },
      { status: 'COMPLETED', duration_minutes: 960 },
    ],
    [{ fasting_type: '18:6' }, { fasting_type: '18:6', duration_minutes: 960 }],
  ])(
    'recalculates a missing duration on a %j edit',
    async (fields, expected) => {
      vi.mocked(fastingRepository.lockFast).mockResolvedValue(
        fastRow({ duration_minutes: null })
      );
      vi.mocked(fastingRepository.updateFast).mockResolvedValue(fastRow());
      await run({ action: 'update_fasting', fast_id: FAST_ID, ...fields });
      expect(fastingRepository.updateFast).toHaveBeenCalledWith(
        FAST_ID,
        'user-1',
        expected,
        LOCKED
      );
    }
  );

  it.each([
    {
      label: 'end before start',
      row: fastRow({
        start_time: new Date('2026-06-02T12:00:00Z'),
        end_time: new Date('2026-06-01T20:00:00Z'),
        duration_minutes: null,
      }),
    },
    {
      label: 'end in the future',
      row: fastRow({
        end_time: new Date('2999-06-02T12:00:00Z'),
        duration_minutes: null,
      }),
    },
  ])(
    'can cancel or rename, but not complete, a fast whose stored window has $label',
    async ({ row }) => {
      vi.mocked(fastingRepository.lockFast).mockResolvedValue(row);
      vi.mocked(fastingRepository.updateFast).mockResolvedValue(row);
      const statusResult = await run({
        action: 'update_fasting',
        fast_id: FAST_ID,
        fasting_status: 'CANCELLED',
      });
      expect(statusResult).not.toContain('VALIDATION');
      expect(fastingRepository.updateFast).toHaveBeenLastCalledWith(
        FAST_ID,
        'user-1',
        { status: 'CANCELLED' },
        LOCKED
      );
      const typeResult = await run({
        action: 'update_fasting',
        fast_id: FAST_ID,
        fasting_type: '18:6',
      });
      expect(typeResult).not.toContain('VALIDATION');
      expect(fastingRepository.updateFast).toHaveBeenLastCalledWith(
        FAST_ID,
        'user-1',
        { fasting_type: '18:6' },
        LOCKED
      );
      vi.mocked(fastingRepository.lockFast).mockResolvedValue({
        ...row,
        status: 'CANCELLED',
      });
      vi.mocked(fastingRepository.updateFast).mockClear();
      expect(
        await run({
          action: 'update_fasting',
          fast_id: FAST_ID,
          fasting_status: 'COMPLETED',
        })
      ).toContain('VALIDATION');
      expect(fastingRepository.updateFast).not.toHaveBeenCalled();
    }
  );

  it('keeps seconds on offset-free local start_time during edit', async () => {
    vi.mocked(fastingRepository.lockFast).mockResolvedValue(
      fastRow({
        start_time: new Date('2026-06-01T23:00:00Z'),
        end_time: new Date('2026-06-02T15:00:00Z'),
      })
    );
    vi.mocked(fastingRepository.updateFast).mockResolvedValue(fastRow());
    await run(
      {
        action: 'update_fasting',
        fast_id: FAST_ID,
        start_time: '2026-06-01T20:00:59',
      },
      'America/Argentina/Cordoba'
    );
    expect(fastingRepository.updateFast).toHaveBeenCalledWith(
      FAST_ID,
      'user-1',
      {
        start_time: '2026-06-01T23:00:59.000Z',
        duration_minutes: 959,
      },
      LOCKED
    );
  });

  it.each([
    [{}, 'at least one of'],
    [{ fasting_status: 'COMPLETED' }, 'needs an end_time'],
    [{ end_time: '2026-06-01T10:00:00Z' }, 'after start_time'],
    [{ start_time: '2026-02-30T10:00:00Z' }, 'start_time must be'],
    [{ start_time: '2026-06-01T29:75:00' }, 'start_time must be'],
    [{ start_time: '2026-06-01' }, 'start_time must be'],
    [{ start_time: '2026-06-01Txx:30:00' }, 'start_time must be'],
    [{ end_time: '2026-02-30T12:00:00Z' }, 'end_time must be an ISO'],
    [{ end_time: '2026-06-02T29:75:00' }, 'end_time must be an ISO'],
    [{ end_time: '2026-06-02' }, 'end_time must be an ISO'],
    [{ end_time: '2026-06-02Txx:30:00' }, 'end_time must be an ISO'],
  ])('refuses %j', async (fields, message) => {
    vi.mocked(fastingRepository.lockFast).mockResolvedValue(
      fastRow({ status: 'ACTIVE', end_time: null, duration_minutes: null })
    );
    expect(
      await run({ action: 'update_fasting', fast_id: FAST_ID, ...fields })
    ).toContain(message);
    expect(fastingRepository.updateFast).not.toHaveBeenCalled();
  });

  it('refuses a blank fast_id on update_fasting', async () => {
    expect(
      await run({
        action: 'update_fasting',
        fast_id: '',
        fasting_type: '16:8',
      })
    ).toContain('VALIDATION');
    expect(fastingRepository.updateFast).not.toHaveBeenCalled();
  });

  it('refuses times that overlap another fast, leaving itself out', async () => {
    vi.mocked(fastingRepository.lockFast).mockResolvedValue(fastRow());
    vi.mocked(fastingRepository.hasOverlappingFast).mockResolvedValueOnce(true);
    expect(
      await run({
        action: 'update_fasting',
        fast_id: FAST_ID,
        end_time: '2026-06-02T22:00:00Z',
      })
    ).toContain('overlap another fast');
    expect(fastingRepository.hasOverlappingFast).toHaveBeenCalledWith(
      'user-1',
      new Date('2026-06-01T20:00:00Z'),
      '2026-06-02T22:00:00.000Z',
      LOCKED,
      FAST_ID
    );
    expect(fastingRepository.updateFast).not.toHaveBeenCalled();
  });

  it('refuses to move the start of a running fast into the future', async () => {
    vi.mocked(fastingRepository.lockFast).mockResolvedValue(
      fastRow({ status: 'ACTIVE', end_time: null, duration_minutes: null })
    );
    expect(
      await run({
        action: 'update_fasting',
        fast_id: FAST_ID,
        start_time: '2999-06-01T20:00:00Z',
      })
    ).toContain('start_time cannot be in the future');
    expect(fastingRepository.updateFast).not.toHaveBeenCalled();
  });

  it('returns an error message when the transaction fails', async () => {
    vi.mocked(fastingRepository.withUserLock).mockRejectedValueOnce(
      new Error('connection lost')
    );
    expect(
      await run({
        action: 'update_fasting',
        fast_id: FAST_ID,
        fasting_type: '18:6',
      })
    ).toContain('DB_ERROR');
  });

  it.each([
    ['COMPLETED', { fasting_status: 'CANCELLED' }, false],
    ['CANCELLED', { fasting_status: 'COMPLETED' }, true],
    ['COMPLETED', { fasting_type: '18:6' }, false],
  ])('on a %s fast, %j checks overlaps: %s', async (status, fields, checks) => {
    vi.mocked(fastingRepository.lockFast).mockResolvedValue(
      fastRow({ status })
    );
    vi.mocked(fastingRepository.updateFast).mockResolvedValue(fastRow());
    await run({ action: 'update_fasting', fast_id: FAST_ID, ...fields });
    expect(fastingRepository.hasOverlappingFast).toHaveBeenCalledTimes(
      checks ? 1 : 0
    );
  });
});

describe('delete_fasting', () => {
  it('deletes the fast and says which one it was', async () => {
    vi.mocked(fastingRepository.deleteFastingLog).mockResolvedValue(fastRow());
    expect(await run({ action: 'delete_fasting', fast_id: FAST_ID })).toBe(
      '✅ Fast deleted: COMPLETED (16:8): 2026-06-01 20:00 → 2026-06-02 12:00, 16h 0m.'
    );
    expect(fastingRepository.deleteFastingLog).toHaveBeenCalledWith(
      FAST_ID,
      'user-1'
    );
  });

  it('reports a fast that does not exist', async () => {
    vi.mocked(fastingRepository.deleteFastingLog).mockResolvedValue(undefined);
    expect(await run({ action: 'delete_fasting', fast_id: FAST_ID })).toContain(
      'NOT_FOUND'
    );
  });

  it('refuses an ID that is not a UUID', async () => {
    expect(
      await run({ action: 'delete_fasting', fast_id: 'last one' })
    ).toContain('VALIDATION');
    expect(fastingRepository.deleteFastingLog).not.toHaveBeenCalled();
  });

  it('refuses a blank fast_id', async () => {
    expect(await run({ action: 'delete_fasting', fast_id: '' })).toContain(
      'VALIDATION'
    );
    expect(fastingRepository.deleteFastingLog).not.toHaveBeenCalled();
  });

  it('ignores a blank fast_id on unrelated check-in actions', async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      default_weight_unit: 'kg',
      default_measurement_unit: 'cm',
    } as never);
    vi.mocked(measurementService.upsertCheckInMeasurements).mockResolvedValue(
      {} as never
    );
    const result = await run({
      action: 'log_biometrics',
      entry_date: '2026-06-01',
      weight: 80,
      fast_id: '',
    });
    expect(result).toContain('Biometrics logged');
    expect(measurementService.upsertCheckInMeasurements).toHaveBeenCalled();
  });
});

describe('log_sleep', () => {
  it('defaults wake time to 7 AM UTC and derives bedtime from the duration', async () => {
    vi.mocked(measurementService.processSleepEntry).mockResolvedValue({
      id: 's1',
    });

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_sleep',
        entry_date: '2026-06-01',
        duration_seconds: 27000,
        sleep_score: 85,
      },
      opts
    );

    // The provided sleep_score must not be echoed: it is never stored
    // (processSleepEntry computes its own score).
    expect(result).toBe('✅ Sleep logged for 2026-06-01 (7h 30m).');
    expect(measurementService.processSleepEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      {
        entry_date: '2026-06-01',
        bedtime: '2026-05-31T23:30:00.000Z',
        wake_time: '2026-06-01T07:00:00.000Z',
        duration_in_seconds: 27000,
        source: 'manual',
      }
    );
  });

  it("anchors the default wake time at 7 AM in the user's timezone", async () => {
    vi.mocked(measurementService.processSleepEntry).mockResolvedValue({
      id: 's1',
    });
    const tokyoTools = buildCheckinTools('user-1', 'Asia/Tokyo');

    await tokyoTools.sparky_manage_checkin.execute!(
      {
        action: 'log_sleep',
        entry_date: '2026-06-01',
        duration_seconds: 27000,
      },
      opts
    );

    // 7 AM in Tokyo on 2026-06-01 is 22:00 UTC the previous day.
    expect(measurementService.processSleepEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      {
        entry_date: '2026-06-01',
        bedtime: '2026-05-31T14:30:00.000Z',
        wake_time: '2026-05-31T22:00:00.000Z',
        duration_in_seconds: 27000,
        source: 'manual',
      }
    );
  });

  it('derives wake time from bedtime using the default 8h duration', async () => {
    vi.mocked(measurementService.processSleepEntry).mockResolvedValue({
      id: 's1',
    });

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_sleep',
        entry_date: '2026-06-01',
        bedtime: '2026-05-31T22:00:00.000Z',
      },
      opts
    );

    expect(result).toBe('✅ Sleep logged for 2026-06-01 (recorded).');
    expect(measurementService.processSleepEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      {
        entry_date: '2026-06-01',
        bedtime: '2026-05-31T22:00:00.000Z',
        wake_time: '2026-06-01T06:00:00.000Z',
        duration_in_seconds: 28800,
        source: 'manual',
      }
    );
  });

  it('stamps record_utc_offset_minutes from an explicit-offset caller timestamp', async () => {
    vi.mocked(measurementService.processSleepEntry).mockResolvedValue({
      id: 's1',
    });

    await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_sleep',
        entry_date: '2026-06-01',
        bedtime: '2026-05-31T22:00:00+05:30',
      },
      opts
    );

    expect(measurementService.processSleepEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ record_utc_offset_minutes: 330 })
    );
  });

  it('falls back to the wake_time offset when bedtime carries none', async () => {
    vi.mocked(measurementService.processSleepEntry).mockResolvedValue({
      id: 's1',
    });

    await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_sleep',
        entry_date: '2026-06-01',
        wake_time: '2026-06-01T06:00:00-04:00',
      },
      opts
    );

    expect(measurementService.processSleepEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ record_utc_offset_minutes: -240 })
    );
  });

  it('leaves the stamp unset for Z-suffixed and generated timestamps', async () => {
    vi.mocked(measurementService.processSleepEntry).mockResolvedValue({
      id: 's1',
    });

    await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_sleep',
        entry_date: '2026-06-01',
        bedtime: '2026-05-31T22:00:00.000Z',
      },
      opts
    );

    const payload = vi.mocked(measurementService.processSleepEntry).mock
      .calls[0][2];
    expect(payload.record_utc_offset_minutes).toBeUndefined();
  });
});

describe('list_checkin_diary', () => {
  it('renders all sections with unit conversion', async () => {
    mockEmptyDiary();
    vi.mocked(
      measurementService.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([
      {
        id: 'ci-1',
        entry_date: '2026-06-01',
        weight: 80,
        height: null,
        body_fat_percentage: null,
        neck: null,
        waist: 90,
        hips: null,
        steps: 9000,
      },
    ]);
    vi.mocked(moodRepository.getCheckinsForDate).mockResolvedValue([
      moodRow({
        // Stored on the 10-100 scale the column holds; read back as 8/10.
        mood_value: 80,
        notes: 'Good',
      }),
    ]);
    vi.mocked(
      sleepRepository.getSleepEntriesByUserIdAndDateRange
    ).mockResolvedValue([
      {
        id: 's1',
        entry_date: '2026-06-01',
        duration_in_seconds: 27000,
        sleep_score: 85,
        bedtime: '2026-05-31T23:30:00.000Z',
        wake_time: '2026-06-01T07:00:00.000Z',
        source: 'manual',
        created_at: '2026-06-01T08:00:00Z',
      },
    ]);
    vi.mocked(fastingRepository.getFastingLogsOverlappingDay).mockResolvedValue(
      [
        {
          id: 'f1',
          start_time: '2026-06-01T20:00:00.000Z',
          end_time: null,
          status: 'ACTIVE',
          fasting_type: '16:8',
        },
      ]
    );
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDate
    ).mockResolvedValue([
      {
        id: 'm1',
        value: '120',
        notes: null,
        entry_date: '2026-06-01',
        created_at: '2026-06-01T09:00:00Z',
        custom_categories: { name: 'Blood Pressure', measurement_type: 'mmHg' },
      },
    ]);
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      default_weight_unit: 'lbs',
    });

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '### Check-in Diary: 2026-06-01\n\n' +
        '#### Biometrics\n' +
        `- **Weight:** ${80 * 2.20462262} lbs\n` +
        '- **Steps:** 9000\n' +
        '- **Waist:** 90 cm\n' +
        '\n' +
        '## Mood\n' +
        '- 12:00 8/10 — Good\n' +
        '\n' +
        '## Sleep\n' +
        '- 7h 30m | score: 85/100 | bed: 2026-05-31 23:30 | wake: 2026-06-01 07:00 | (manual)\n' +
        '\n' +
        '## Fasting\n' +
        '- ACTIVE (16:8): 2026-06-01 20:00\n' +
        '\n' +
        '## Custom Metrics\n' +
        '- **Blood Pressure**: 120 mmHg\n' +
        '\n'
    );
  });

  it('lists synced custom metrics only with include_custom, with units', async () => {
    mockEmptyDiary();
    const custom = (
      name: string,
      value: string,
      unit: string,
      source: string,
      display_name: string | null = null
    ) => ({
      id: name,
      value,
      notes: null,
      source,
      entry_date: '2026-06-01',
      created_at: '2026-06-01T09:00:00Z',
      custom_categories: { name, display_name, measurement_type: unit },
    });
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDate
    ).mockResolvedValue([
      custom('walking_speed_max', '4.61', 'm/s', 'HealthKit'),
      custom('hrv_avg', '40.25', 'ms', 'Health Connect', 'HRV'),
      custom('Coffee', '2', 'cups', 'manual'),
      custom('Headache', '3', 'N/A', 'sparky'),
      custom('Blood sugar', '', 'mg/dL', 'manual'),
    ]);

    const hidden = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );
    expect(hidden).toBe(
      '### Check-in Diary: 2026-06-01\n\n' +
        '## Custom Metrics\n' +
        '- **Blood sugar**: \n' +
        '- **Coffee**: 2 cups\n' +
        '- **Headache**: 3\n' +
        '- 2 synced values (HealthKit, Health Connect) not shown; pass include_custom: true to list them.\n' +
        '\n'
    );

    const shown = await tools.sparky_manage_checkin.execute!(
      {
        action: 'list_checkin_diary',
        entry_date: '2026-06-01',
        include_custom: true,
      },
      opts
    );
    expect(shown).toBe(
      '### Check-in Diary: 2026-06-01\n\n' +
        '## Custom Metrics\n' +
        '- **Blood sugar**: \n' +
        '- **Coffee**: 2 cups\n' +
        '- **Headache**: 3\n' +
        '- **HRV**: 40.25 ms (Health Connect)\n' +
        '- **walking_speed_max**: 4.61 m/s (HealthKit)\n' +
        '\n'
    );
  });

  it('says only synced values exist when every custom value is hidden', async () => {
    mockEmptyDiary();
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDate
    ).mockResolvedValue([
      {
        id: 'x',
        value: '52',
        source: 'HealthKit',
        entry_date: '2026-06-01',
        custom_categories: { name: 'heart_rate_min', measurement_type: 'bpm' },
      },
    ]);
    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );
    expect(result).not.toContain('No check-in data');
    expect(result).toContain('1 synced value (HealthKit) not shown');
  });

  it('renders fasting times from pg Date objects as local date and time', async () => {
    mockEmptyDiary();
    vi.mocked(fastingRepository.getFastingLogsOverlappingDay).mockResolvedValue(
      [
        {
          id: 'f1',
          start_time: new Date('2026-06-01T20:00:00Z'),
          end_time: new Date('2026-06-02T12:00:00Z'),
          status: 'COMPLETED',
          fasting_type: '16:8',
        },
      ]
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '### Check-in Diary: 2026-06-01\n\n' +
        '## Fasting\n' +
        '- COMPLETED (16:8): 2026-06-01 20:00 → 2026-06-02 12:00\n' +
        '\n'
    );
    expect(fastingRepository.getFastingLogsOverlappingDay).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      'UTC'
    );
  });

  it('renders checkin diary mood section with tags', async () => {
    mockEmptyDiary();
    vi.mocked(moodRepository.getCheckinsForDate).mockResolvedValue([
      moodRow({
        mood_value: 70,
        notes: 'Feeling okay',
        mood_tags: ['anxious', 'worried'],
      }),
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '### Check-in Diary: 2026-06-01\n\n' +
        '## Mood\n' +
        '- 12:00 7/10 [😰 Anxious, 😟 Worried] — Feeling okay\n\n'
    );
  });

  it('renders energy and focus in the diary mood line, skipping null ratings', async () => {
    mockEmptyDiary();
    vi.mocked(moodRepository.getCheckinsForDate).mockResolvedValue([
      moodRow({ mood_value: 70, energy_value: 3, focus_value: null }),
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '### Check-in Diary: 2026-06-01\n\n' +
        '## Mood\n' +
        '- 12:00 7/10, energy 3/5\n\n'
    );
  });

  it('lists every check-in of the day in time order, omitting /10 when mood is null', async () => {
    mockEmptyDiary();
    vi.mocked(moodRepository.getCheckinsForDate).mockResolvedValue([
      moodRow({
        id: 'mood-1',
        mood_value: 80,
        entry_timestamp: new Date('2026-06-01T08:05:00Z'),
      }),
      moodRow({
        id: 'mood-2',
        mood_value: null,
        energy_value: 2,
        notes: 'Crashed',
        entry_timestamp: new Date('2026-06-01T15:40:00Z'),
      }),
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '### Check-in Diary: 2026-06-01\n\n' +
        '## Mood\n' +
        '- 08:05 8/10\n' +
        '- 15:40 energy 2/5 — Crashed\n\n'
    );
  });

  it('shows the derived mood when no manual check-in has a mood', async () => {
    mockEmptyDiary();
    vi.mocked(moodRepository.getCheckinsForDate).mockResolvedValue([
      moodRow({ mood_value: null, energy_value: 4 }),
    ]);
    vi.mocked(moodRepository.getLegacyMoodEntryForDate).mockResolvedValue(
      legacyRow({ id: 'mood-g', mood_value: 60, source: 'garmin' })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '### Check-in Diary: 2026-06-01\n\n' +
        '## Mood\n' +
        '- 12:00 energy 4/5\n' +
        '- Derived mood (garmin): 6/10\n\n'
    );
  });

  it('shows a Garmin-only day as the derived mood', async () => {
    mockEmptyDiary();
    vi.mocked(moodRepository.getLegacyMoodEntryForDate).mockResolvedValue(
      legacyRow({ id: 'mood-g', mood_value: 60, source: 'garmin' })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '### Check-in Diary: 2026-06-01\n\n' +
        '## Mood\n' +
        '- Derived mood (garmin): 6/10\n\n'
    );
  });

  it('hides the derived mood when a manual check-in has a mood', async () => {
    mockEmptyDiary();
    vi.mocked(moodRepository.getCheckinsForDate).mockResolvedValue([
      moodRow({ mood_value: 80 }),
    ]);
    vi.mocked(moodRepository.getLegacyMoodEntryForDate).mockResolvedValue(
      legacyRow({ id: 'mood-g', mood_value: 20, source: 'garmin' })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(String(result)).not.toContain('Derived');
    expect(result).toContain('- 12:00 8/10\n');
  });

  it('reads empty metrics or paging placeholders with entry_date as a diary call', async () => {
    for (const blank of [
      { metrics: [] },
      { metrics: '[]' },
      { metrics: undefined },
      { limit: null, offset: '' },
      { limit: undefined, offset: null },
    ]) {
      mockEmptyDiary();
      const result = await tools.sparky_manage_checkin.execute!(
        { entry_date: '2026-06-01', ...blank } as unknown as {
          action: 'list_checkin_diary';
        },
        opts
      );
      expect(result).toContain('### Check-in Diary: 2026-06-01');
    }
  });

  it('defaults to today and reports an empty diary', async () => {
    mockEmptyDiary();

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary' },
      opts
    );

    expect(result).toBe(
      '### Check-in Diary: today\n\nNo check-in data found for this date.\n'
    );
    expect(
      measurementService.getCheckInMeasurementsByDateRange
    ).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      todayInZone('UTC'),
      todayInZone('UTC')
    );
  });
});

describe('get_fasting_status', () => {
  it('returns the active fasting session', async () => {
    vi.mocked(fastingRepository.getCurrentFast).mockResolvedValue({
      id: 'f1',
      user_id: 'user-1',
      start_time: '2026-06-01T20:00:00.000Z',
      end_time: null,
      status: 'ACTIVE',
      fasting_type: '16:8',
      created_at: '2026-06-01T20:00:01.000Z',
      target_end_time: null,
    });

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'get_fasting_status' },
      opts
    );

    expect(result).toBe(
      '# Fasting Status\n\n' +
        JSON.stringify(
          {
            id: 'f1',
            user_id: 'user-1',
            start_time: '2026-06-01T20:00:00.000Z',
            end_time: null,
            fasting_status: 'ACTIVE',
            fasting_type: '16:8',
            created_at: '2026-06-01T20:00:01.000Z',
          },
          null,
          2
        )
    );
  });

  it('reports when no fast is active', async () => {
    vi.mocked(fastingRepository.getCurrentFast).mockResolvedValue(undefined);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'get_fasting_status' },
      opts
    );

    expect(result).toBe('No active fasting session.');
  });
});

describe('get_biometrics_history', () => {
  const synced = (day: string, name: string, value: string, unit = 'bpm') => ({
    id: `${day}-${name}`,
    value,
    source: 'HealthKit',
    entry_date: day,
    entry_timestamp: `${day}T00:00:00.000Z`,
    custom_categories: { id: name, name, measurement_type: unit },
  });

  function mockHistory(
    standard: Record<string, unknown>[],
    custom: Record<string, unknown>[] = []
  ) {
    vi.mocked(
      measurementService.getCheckInMeasurementsByDateRange
    ).mockResolvedValue(standard);
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue(custom);
  }

  async function history(args: Record<string, unknown>) {
    const result = (await tools.sparky_manage_checkin.execute!(
      { action: 'get_biometrics_history', ...args },
      opts
    )) as string;
    return { result, json: JSON.parse(result.split('\n\n---\n')[0]!) };
  }

  it('returns one compact row per day, newest first, without ids or empty fields', async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      default_weight_unit: 'lbs',
    });
    mockHistory(
      [
        {
          id: 'row-2',
          user_id: 'user-1',
          entry_date: '2026-06-02',
          weight: 80,
          body_fat_percentage: '22.0',
          muscle_mass_kg: '35.00',
          steps: 9000,
          neck: null,
          updated_at: new Date('2026-06-02T06:10:00Z'),
        },
        {
          id: 'row-1',
          user_id: 'user-1',
          entry_date: '2026-06-01',
          weight: 81,
          steps: null,
          updated_at: new Date('2026-06-01T06:05:00Z'),
        },
      ],
      [
        {
          id: 'custom-1',
          value: '82',
          source: 'manual',
          entry_date: '2026-06-02',
          custom_categories: {
            id: 'category-1',
            name: 'Abdomen',
            measurement_type: 'cm',
          },
        },
      ]
    );

    const { json } = await history({
      start_date: '2026-06-01',
      end_date: '2026-06-02',
    });

    expect(json).toEqual({
      start_date: '2026-06-01',
      end_date: '2026-06-02',
      weight_unit: 'lbs',
      measurement_unit: 'cm',
      total_count: 2,
      has_more: false,
      next_offset: null,
      days: [
        {
          date: '2026-06-02',
          weight: 176.37,
          steps: 9000,
          body_fat: 22,
          muscle_mass: 77.16,
          updated_at: '2026-06-02T06:10:00.000Z',
          custom: [
            { name: 'Abdomen', value: '82', unit: 'cm', source: 'manual' },
          ],
        },
        {
          date: '2026-06-01',
          weight: 178.57,
          updated_at: '2026-06-01T06:05:00.000Z',
        },
      ],
    });
    expect(
      measurementService.getCheckInMeasurementsByDateRange
    ).toHaveBeenCalledWith('user-1', 'user-1', '2026-06-01', '2026-06-02');
  });

  it('leaves synced custom metrics out unless include_custom is set', async () => {
    mockHistory(
      [
        {
          entry_date: '2026-06-01',
          steps: 5000,
          updated_at: '2026-06-01T23:00:00Z',
        },
      ],
      [
        synced('2026-06-01', 'heart_rate_min', '52'),
        synced('2026-06-01', 'walking_speed_max', '4.61', 'm/s'),
        {
          ...synced('2026-06-02', 'respiratory_rate_min', '7.5'),
          source: 'Health Connect',
        },
      ]
    );

    const { json } = await history({});
    expect(json.days).toEqual([
      {
        date: '2026-06-01',
        steps: 5000,
        updated_at: '2026-06-01T23:00:00.000Z',
      },
    ]);
    expect(json.custom_left_out).toBe(
      '3 synced custom metric values (HealthKit, Health Connect) in this range left out. Pass include_custom: true, or use get_custom_metrics_history.'
    );

    // A row without a source counts as entered by hand; under metrics it is
    // left out and named as such, never as an empty source.
    const withMetrics = await history({ metrics: 'steps' });
    expect(withMetrics.json.custom_left_out).toBe(
      '3 custom metric values (HealthKit, Health Connect) in this range left out. Pass include_custom: true, or use get_custom_metrics_history.'
    );

    const all = await history({ include_custom: 'true' });
    expect(all.json.custom_left_out).toBeUndefined();
    expect(all.json.days).toEqual([
      {
        date: '2026-06-02',
        custom: [
          {
            name: 'respiratory_rate_min',
            value: '7.5',
            unit: 'bpm',
            source: 'Health Connect',
          },
        ],
      },
      {
        date: '2026-06-01',
        steps: 5000,
        updated_at: '2026-06-01T23:00:00.000Z',
        custom: [
          {
            name: 'heart_rate_min',
            value: '52',
            unit: 'bpm',
            source: 'HealthKit',
          },
          {
            name: 'walking_speed_max',
            value: '4.61',
            unit: 'm/s',
            source: 'HealthKit',
          },
        ],
      },
    ]);
  });

  it('keeps only the requested metrics and the days that have them', async () => {
    mockHistory(
      [
        {
          entry_date: '2026-06-03',
          steps: 7000,
          updated_at: '2026-06-03T22:00:00Z',
        },
        {
          entry_date: '2026-06-02',
          weight: 80,
          waist: 90,
          steps: 6000,
          updated_at: '2026-06-02T06:00:00Z',
        },
        {
          entry_date: '2026-06-01',
          body_fat_percentage: 16.025,
          updated_at: '2026-06-01T06:00:00Z',
        },
      ],
      [{ ...synced('2026-06-02', 'Mood note', '3'), source: 'manual' }]
    );

    const { json } = await history({ metrics: ['weight', 'body_fat'] });
    expect(json.total_count).toBe(2);
    expect(json.days).toEqual([
      {
        date: '2026-06-02',
        weight: 80,
        updated_at: '2026-06-02T06:00:00.000Z',
      },
      {
        date: '2026-06-01',
        body_fat: 16.03,
        updated_at: '2026-06-01T06:00:00.000Z',
      },
    ]);
    expect(json.custom_left_out).toContain(
      '1 custom metric value (manual) in this range left out'
    );

    // Messy model input: one string, stored column names, any case.
    const messy = await history({ metrics: ' Weight, BODY_FAT_PERCENTAGE ' });
    expect(messy.json.days).toEqual(json.days);
    const encoded = await history({ metrics: '["weights", "bodyfat"]' });
    expect(encoded.json.days).toEqual(json.days);
  });

  it('names a value without a source as such in the left-out note', async () => {
    mockHistory(
      [
        {
          entry_date: '2026-06-01',
          weight: 80,
          updated_at: '2026-06-01T06:00:00Z',
        },
      ],
      [
        { ...synced('2026-06-01', 'Coffee', '2', 'cups'), source: null },
        synced('2026-06-01', 'heart_rate_min', '52'),
      ]
    );
    const { json } = await history({ metrics: ['weight'] });
    expect(json.custom_left_out).toContain('(no source, HealthKit)');
  });

  it('publishes metrics as a string or an array', () => {
    const schema = z.toJSONSchema(manageCheckinInput, { io: 'input' });
    const types = JSON.stringify(
      (schema.properties as Record<string, unknown>).metrics
    ).match(/"type":"\w+"/g);
    expect(types).toEqual(
      expect.arrayContaining(['"type":"string"', '"type":"array"'])
    );
  });

  it('rejects booleans and arrays as page counts', async () => {
    mockHistory([{ entry_date: '2026-06-01', weight: 80 }]);
    for (const paging of [
      { limit: true },
      { limit: [2] },
      { offset: [2] },
      { offset: false },
      { limit: '2.5' },
      { limit: ' 1e2 ' },
    ]) {
      const result = (await tools.sparky_manage_checkin.execute!(
        { action: 'get_biometrics_history', ...paging } as unknown as {
          action: 'get_biometrics_history';
        },
        opts
      )) as string;
      expect(result).toContain('Error');
    }
    const ok = await history({ limit: ' 2 ', offset: 0 });
    expect(ok.json.days).toHaveLength(1);
  });

  it('rejects an oversized metrics value quickly, without scanning it', async () => {
    mockHistory([]);
    const quotes = `a${"'".repeat(200_000)}a`;
    for (const metrics of [quotes, [quotes], Array(500).fill('weight')]) {
      const started = Date.now();
      const result = (await tools.sparky_manage_checkin.execute!(
        {
          action: 'get_biometrics_history',
          metrics: metrics as unknown as ['weight'],
        },
        opts
      )) as string;
      expect(Date.now() - started).toBeLessThan(2000);
      expect(result).toContain('Error');
    }
    expect(
      measurementService.getCheckInMeasurementsByDateRange
    ).not.toHaveBeenCalled();
  });

  it('rejects an unknown metric with the valid names', async () => {
    mockHistory([]);
    const result = (await tools.sparky_manage_checkin.execute!(
      {
        action: 'get_biometrics_history',
        metrics: ['weight', 'bloodsugar'] as unknown as ['weight'],
      },
      opts
    )) as string;
    expect(result).toContain('Error');
    expect(result).toContain('resting_heart_rate');
    expect(
      measurementService.getCheckInMeasurementsByDateRange
    ).not.toHaveBeenCalled();
  });

  it('pages through days with limit and offset', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({
      entry_date: `2026-06-0${5 - i}`,
      weight: 80 + i,
      updated_at: `2026-06-0${5 - i}T06:00:00Z`,
    }));
    mockHistory(rows);

    const first = await history({ limit: 2 });
    expect(first.json.days.map((d: { date: string }) => d.date)).toEqual([
      '2026-06-05',
      '2026-06-04',
    ]);
    expect(first.json).toMatchObject({
      total_count: 5,
      has_more: true,
      next_offset: 2,
    });

    // A model filling every field sends null or "" for "not set".
    const blank = await history({ limit: null, offset: '' });
    expect(blank.json).toMatchObject({ total_count: 5, has_more: false });
    expect(blank.json.days).toHaveLength(5);

    const last = await history({ limit: '2', offset: '4' });
    expect(last.json.days.map((d: { date: string }) => d.date)).toEqual([
      '2026-06-01',
    ]);
    expect(last.json).toMatchObject({ has_more: false, next_offset: null });
  });

  it('fits 30 days of weight in one reply even with many synced metrics', async () => {
    const days = Array.from({ length: 30 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
      return d;
    });
    mockHistory(
      days.map((day, i) => ({
        id: `r${i}`,
        user_id: 'user-1',
        entry_date: day,
        weight: 96 + i / 10,
        steps: 8000 + i,
        bmr: 2200,
        neck: null,
        hips: null,
        updated_at: `${day}T05:30:00.000Z`,
      })),
      days.flatMap((day) =>
        Array.from({ length: 25 }, (_, k) =>
          synced(day, `healthkit_metric_${k}`, '12.5')
        )
      )
    );

    const { result, json } = await history({
      start_date: days[0],
      end_date: days[29],
      metrics: ['weight'],
    });
    expect(result).not.toContain('truncated');
    expect(json.days).toHaveLength(30);
    expect(json.days[0]).toEqual({
      date: days[29],
      weight: 98.9,
      updated_at: `${days[29]}T05:30:00.000Z`,
    });
  });

  it('caps one day of custom values so the reply stays whole JSON', async () => {
    mockHistory(
      [
        {
          entry_date: '2026-06-01',
          weight: 80,
          updated_at: '2026-06-01T06:00:00Z',
        },
      ],
      Array.from({ length: 25 }, (_, k) => ({
        ...synced('2026-06-01', `note_metric_${k}`, 'x'.repeat(390), 'N/A'),
        source: 'manual',
      }))
    );

    const { result, json } = await history({});
    expect(result).not.toContain('truncated');
    const day = json.days[0];
    expect(day.weight).toBe(80);
    expect(day.custom.length).toBeLessThan(25);
    expect(day.custom_not_shown).toBe(
      `${25 - day.custom.length} more custom values this day; use get_custom_metrics_history with start_date and end_date 2026-06-01 for all of them, adding category_name for one metric if that is still too long.`
    );
  });

  it('keeps entered values and their notes when a day is capped', async () => {
    mockHistory(
      [],
      [
        ...Array.from({ length: 25 }, (_, k) =>
          synced('2026-06-01', `synced_metric_${k}`, 'y'.repeat(300))
        ),
        {
          ...synced('2026-06-01', 'Coffee', '2', 'unit'),
          source: 'manual',
          notes: 'after lunch',
        },
      ]
    );
    const { json } = await history({ include_custom: true });
    expect(json.days[0].custom[0]).toEqual({
      name: 'Coffee',
      value: '2',
      source: 'manual',
      notes: 'after lunch',
    });
    expect(json.days[0].custom_not_shown).toMatch(/^\d+ more custom values/);
  });

  it('defaults to the full history range', async () => {
    mockHistory([]);
    const { json } = await history({});
    expect(json).toEqual({
      start_date: '1970-01-01',
      end_date: '9999-12-31',
      weight_unit: 'kg',
      measurement_unit: 'cm',
      total_count: 0,
      has_more: false,
      next_offset: null,
      days: [],
    });
    expect(
      measurementService.getCheckInMeasurementsByDateRange
    ).toHaveBeenCalledWith('user-1', 'user-1', '1970-01-01', '9999-12-31');
  });

  it('reads a paging call without an action as a history request', async () => {
    mockHistory([
      {
        entry_date: '2026-06-02',
        weight: 80,
        updated_at: '2026-06-02T06:00:00Z',
      },
      {
        entry_date: '2026-06-01',
        weight: 81,
        updated_at: '2026-06-01T06:00:00Z',
      },
    ]);
    const result = (await tools.sparky_manage_checkin.execute!(
      { offset: 1, limit: 1 },
      opts
    )) as string;
    expect(JSON.parse(result).days).toEqual([
      {
        date: '2026-06-01',
        weight: 81,
        updated_at: '2026-06-01T06:00:00.000Z',
      },
    ]);
  });

  it('reads metrics without an action as a history request', async () => {
    mockHistory([
      {
        entry_date: '2026-06-01',
        weight: 80,
        updated_at: '2026-06-01T06:00:00Z',
      },
    ]);
    const result = (await tools.sparky_manage_checkin.execute!(
      { metrics: ['weight'] },
      opts
    )) as string;
    expect(JSON.parse(result).days).toEqual([
      {
        date: '2026-06-01',
        weight: 80,
        updated_at: '2026-06-01T06:00:00.000Z',
      },
    ]);
  });
});

describe('error handling', () => {
  it("maps service 'not found' errors to VALIDATION", async () => {
    vi.mocked(measurementService.getCustomCategories).mockResolvedValue([
      { id: 'c1', name: 'Hydration' },
    ]);
    vi.mocked(
      measurementService.upsertCustomMeasurementEntry
    ).mockRejectedValue(new Error('Custom category with ID c1 not found.'));

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_custom_metric',
        category_name: 'Hydration',
        value: 5,
        entry_date: '2026-06-01',
      },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: Custom category with ID c1 not found.'
    );
  });

  it('returns DB_ERROR for other failures', async () => {
    vi.mocked(moodRepository.createCheckin).mockRejectedValue(
      new Error('boom')
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'log_mood', mood_value: 8, entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(DB_ERROR_TEXT);
  });

  it('normalizes nested log_mood and logs notes with no mood', async () => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({ mood_value: null, notes: 'Anxious today' })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { log_mood: { notes: 'Anxious today', entry_date: '2026-06-01' } } as any,
      opts
    );

    expect(result).toBe(
      '✅ Check-in logged for 2026-06-01 at 12:00: — Anxious today.'
    );
    expect(moodRepository.createCheckin).toHaveBeenCalledWith('user-1', {
      moodValue: null,
      notes: 'Anxious today',
      moodTags: null,
      energyValue: undefined,
      focusValue: undefined,
      entryDate: '2026-06-01',
      entryTimestamp: NOON_JUNE_1,
    });
  });

  it('infers log_mood from notes only without inventing a mood', async () => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({ mood_value: null, notes: 'Anxious today' })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { notes: 'Anxious today', entry_date: '2026-06-01' } as any,
      opts
    );

    expect(result).toBe(
      '✅ Check-in logged for 2026-06-01 at 12:00: — Anxious today.'
    );
    expect(
      vi.mocked(moodRepository.createCheckin).mock.calls[0]![1].moodValue
    ).toBeNull();
  });

  it('logs mood with explicit mood_tags', async () => {
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(
      moodRow({
        mood_value: 80,
        notes: 'Feeling good',
        mood_tags: ['anxious', 'tired'],
      })
    );

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_mood',
        mood_value: 8,
        notes: 'Feeling good',
        mood_tags: ['anxious', 'tired'],
        entry_date: '2026-06-01',
      },
      opts
    );

    expect(result).toBe(
      '✅ Check-in logged for 2026-06-01 at 12:00: 8/10 [😰 Anxious, 😴 Tired] — Feeling good.'
    );
    expect(moodRepository.createCheckin).toHaveBeenCalledWith('user-1', {
      moodValue: 80,
      notes: 'Feeling good',
      moodTags: ['anxious', 'tired'],
      energyValue: undefined,
      focusValue: undefined,
      entryDate: '2026-06-01',
      entryTimestamp: NOON_JUNE_1,
    });
  });
});

// #3378: tool results must give the model local times and stay small enough
// for a 16K-context local model.
describe('check-in tool output size and local times', () => {
  const rawStress = JSON.stringify(
    Array.from({ length: 400 }, (_, i) => [1780000000000 + i * 180000, 30])
  );

  it('shows sleep and fasting times in local time, using the recording zone for sleep', async () => {
    tools = buildCheckinTools('user-1', 'America/New_York');
    mockEmptyDiary();
    vi.mocked(
      sleepRepository.getSleepEntriesByUserIdAndDateRange
    ).mockResolvedValue([
      {
        id: 's1',
        entry_date: '2026-11-02',
        duration_in_seconds: 26700,
        bedtime: '2026-11-02T03:13:31.000Z',
        wake_time: '2026-11-02T11:00:31.000Z',
        source: 'garmin',
        created_at: '2026-11-02T12:00:00Z',
      },
      {
        id: 's2',
        entry_date: '2026-11-02',
        duration_in_seconds: 1800,
        bedtime: '2026-11-02T13:00:00.000Z',
        wake_time: '2026-11-02T13:30:00.000Z',
        source: 'manual',
        record_timezone: 'Europe/Berlin',
        created_at: '2026-11-02T14:00:00Z',
      },
    ]);
    vi.mocked(fastingRepository.getFastingLogsOverlappingDay).mockResolvedValue(
      [
        {
          id: 'f1',
          start_time: '2026-11-02T01:00:00.000Z',
          end_time: '2026-11-02T17:00:00.000Z',
          status: 'COMPLETED',
          fasting_type: '16:8',
        },
      ]
    );

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-11-02' },
      opts
    );

    expect(result).toBe(
      '### Check-in Diary: 2026-11-02\n\n' +
        '## Sleep\n' +
        '- 7h 25m | bed: 2026-11-01 22:13 | wake: 2026-11-02 06:00 | (garmin)\n' +
        '- 0h 30m | bed: 2026-11-02 14:00 | wake: 2026-11-02 14:30 | times in Europe/Berlin | (manual)\n' +
        '\n' +
        '## Fasting\n' +
        '- COMPLETED (16:8): 2026-11-01 20:00 → 2026-11-02 12:00\n' +
        '\n'
    );
  });

  it('leaves raw data series out of the diary and rounds long decimals', async () => {
    mockEmptyDiary();
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDate
    ).mockResolvedValue([
      {
        id: 'm1',
        value: rawStress,
        notes: 'Source: Garmin',
        entry_date: '2026-06-01',
        created_at: '2026-06-01T09:00:00Z',
        custom_categories: {
          name: 'Raw Stress Data',
          measurement_type: 'JSON',
        },
      },
      {
        id: 'm2',
        value: '42.666666667',
        notes: null,
        entry_date: '2026-06-01',
        created_at: '2026-06-01T09:00:00Z',
        custom_categories: { name: 'HRV', measurement_type: 'ms' },
      },
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '### Check-in Diary: 2026-06-01\n\n' +
        '## Custom Metrics\n' +
        '- **HRV**: 42.67 ms\n' +
        '- **Raw Stress Data**: (raw data series, not shown) — Source: Garmin\n' +
        '\n'
    );
  });

  it('leaves the Garmin series out by its category name after its unit was edited', async () => {
    mockEmptyDiary();
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDate
    ).mockResolvedValue([
      {
        id: 'm1',
        value:
          '{"{\\"time\\":\\"2026-06-01T00:00:00+00:00\\",\\"stress_level\\":30}"}',
        notes: null,
        entry_date: '2026-06-01',
        created_at: '2026-06-01T09:00:00Z',
        custom_categories: {
          name: 'Raw Stress Data',
          measurement_type: 'text',
        },
      },
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toContain(
      '- **Raw Stress Data**: (raw data series, not shown)\n'
    );
  });

  const historyRows = [
    {
      id: 'c1',
      value: '40.25',
      entry_date: '2026-11-01',
      custom_categories: {
        id: 'k1',
        name: 'hrv_last_night_avg',
        display_name: 'HRV Last Night Average',
        measurement_type: 'ms',
      },
    },
    {
      id: 'c2',
      value: rawStress,
      entry_date: '2026-11-01',
      custom_categories: {
        id: 'k2',
        name: 'Raw Stress Data',
        measurement_type: 'JSON',
      },
    },
    {
      id: 'c3',
      value: '42.333333',
      entry_date: '2026-11-02',
      custom_categories: {
        id: 'k1',
        name: 'hrv_last_night_avg',
        display_name: 'HRV Last Night Average',
        measurement_type: 'ms',
      },
    },
    {
      id: 'c4',
      value: '3',
      entry_date: '2026-11-02',
      custom_categories: {
        id: 'k3',
        name: 'Headache',
        measurement_type: 'N/A',
      },
    },
  ];

  it('returns compact custom metric history, newest day first', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue(historyRows);

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'get_custom_metrics_history',
        start_date: '2026-11-01',
        end_date: '2026-11-02',
      },
      opts
    );

    expect(result).toBe(
      '# Custom Metrics History\n\n' +
        '## 2026-11-02\n' +
        '- HRV Last Night Average: 42.33 ms\n' +
        '- Headache: 3\n\n' +
        '## 2026-11-01\n' +
        '- HRV Last Night Average: 40.25 ms\n' +
        '- Raw Stress Data: (raw data series, not shown)'
    );
  });

  it('filters custom metric history by category name or display name', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue(historyRows);

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'get_custom_metrics_history',
        category_name: 'hrv last night average',
      },
      opts
    );

    expect(result).toBe(
      '# Custom Metrics History\n\n' +
        '## 2026-11-02\n' +
        '- HRV Last Night Average: 42.33 ms\n\n' +
        '## 2026-11-01\n' +
        '- HRV Last Night Average: 40.25 ms'
    );
  });

  it('filters custom metric history by stored category name', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue(historyRows);

    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'get_custom_metrics_history',
        category_name: 'hrv_last_night_avg',
      },
      opts
    );

    expect(result).toBe(
      '# Custom Metrics History\n\n' +
        '## 2026-11-02\n' +
        '- HRV Last Night Average: 42.33 ms\n\n' +
        '## 2026-11-01\n' +
        '- HRV Last Night Average: 40.25 ms'
    );
  });

  it('matches a stored category name that has surrounding spaces', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue([
      {
        id: 'c5',
        value: '61',
        entry_date: '2026-11-02',
        custom_categories: { id: 'k5', name: ' HRV ', measurement_type: 'ms' },
      },
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'get_custom_metrics_history', category_name: 'HRV' },
      opts
    );

    expect(result).toBe(
      '# Custom Metrics History\n\n## 2026-11-02\n- HRV: 61 ms'
    );
  });

  it('prefers a stored-name match over another category with that display name', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue([
      {
        id: 'c6',
        value: '61',
        entry_date: '2026-11-02',
        custom_categories: { id: 'k6', name: 'HRV', measurement_type: 'ms' },
      },
      {
        id: 'c7',
        value: '48',
        entry_date: '2026-11-02',
        custom_categories: {
          id: 'k7',
          name: 'hrv_last_night_avg',
          display_name: 'HRV',
          measurement_type: 'ms',
        },
      },
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'get_custom_metrics_history', category_name: 'hrv' },
      opts
    );

    expect(result).toBe(
      '# Custom Metrics History\n\n## 2026-11-02\n- HRV: 61 ms'
    );
  });

  it('asks for the stored name when two metrics share a display name', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue([
      {
        id: 'c10',
        value: '61',
        entry_date: '2026-11-02',
        custom_categories: {
          id: 'k10',
          name: 'garmin_hrv',
          display_name: 'HRV',
          measurement_type: 'ms',
        },
      },
      {
        id: 'c11',
        value: '48',
        entry_date: '2026-11-02',
        custom_categories: {
          id: 'k11',
          name: 'oura_hrv',
          display_name: 'HRV',
          measurement_type: 'ms',
        },
      },
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'get_custom_metrics_history', category_name: 'HRV' },
      opts
    );

    expect(result).toBe(
      '# Custom Metrics History\n\nSeveral metrics match "HRV": garmin_hrv, oura_hrv. Ask again with one of these names as category_name.'
    );
  });

  it('uses an exact stored-name match over one differing only in case', async () => {
    const rows = [
      {
        id: 'c12',
        value: '61',
        entry_date: '2026-11-02',
        custom_categories: {
          id: 'k12',
          name: 'garmin_hrv',
          measurement_type: 'ms',
        },
      },
      {
        id: 'c13',
        value: '48',
        entry_date: '2026-11-02',
        custom_categories: {
          id: 'k13',
          name: 'Garmin_HRV',
          measurement_type: 'ms',
        },
      },
    ];
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue(rows);

    const exact = await tools.sparky_manage_checkin.execute!(
      { action: 'get_custom_metrics_history', category_name: 'Garmin_HRV' },
      opts
    );
    expect(exact).toBe(
      '# Custom Metrics History\n\n## 2026-11-02\n- Garmin_HRV: 48 ms'
    );

    const otherCase = await tools.sparky_manage_checkin.execute!(
      { action: 'get_custom_metrics_history', category_name: 'GARMIN_HRV' },
      opts
    );
    expect(otherCase).toBe(
      '# Custom Metrics History\n\nSeveral metrics match "GARMIN_HRV": garmin_hrv, Garmin_HRV. Ask again with one of these names as category_name.'
    );
  });

  it('labels a metric by its name when the display name is blank', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue([
      {
        id: 'c8',
        value: '7',
        entry_date: '2026-11-02',
        custom_categories: {
          id: 'k8',
          name: 'Energy',
          display_name: '   ',
          measurement_type: 'N/A',
        },
      },
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'get_custom_metrics_history' },
      opts
    );

    expect(result).toBe(
      '# Custom Metrics History\n\n## 2026-11-02\n- Energy: 7'
    );
  });

  it('rejects a blank category_name instead of returning every metric', async () => {
    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'get_custom_metrics_history', category_name: '   ' },
      opts
    );

    expect(String(result)).not.toContain('# Custom Metrics History');
    expect(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).not.toHaveBeenCalled();
  });

  it('keeps a decimal too large to round as written', async () => {
    const huge = `${'9'.repeat(320)}.123`;
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue([
      {
        id: 'c9',
        value: huge,
        entry_date: '2026-11-02',
        custom_categories: { id: 'k9', name: 'Big', measurement_type: 'N/A' },
      },
    ]);

    const result = String(
      await tools.sparky_manage_checkin.execute!(
        { action: 'get_custom_metrics_history' },
        opts
      )
    );

    expect(result).not.toContain('Infinity');
    expect(result).toContain(`- Big: ${huge}`);
  });

  it('names an offset-only recording zone on the sleep line', async () => {
    mockEmptyDiary();
    vi.mocked(
      sleepRepository.getSleepEntriesByUserIdAndDateRange
    ).mockResolvedValue([
      {
        id: 's3',
        entry_date: '2026-06-01',
        duration_in_seconds: 28800,
        bedtime: '2026-05-31T17:00:00.000Z',
        wake_time: '2026-06-01T01:00:00.000Z',
        source: 'manual',
        record_utc_offset_minutes: 330,
        created_at: '2026-06-01T02:00:00Z',
      },
    ]);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'list_checkin_diary', entry_date: '2026-06-01' },
      opts
    );

    expect(result).toContain(
      '- 8h 0m | bed: 2026-05-31 22:30 | wake: 2026-06-01 06:30 | times in UTC+05:30 | (manual)\n'
    );
  });

  it('says so when no custom metric matches', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue(historyRows);

    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'get_custom_metrics_history', category_name: 'Glucose' },
      opts
    );

    expect(result).toBe(
      '# Custom Metrics History\n\nNo custom metrics found for "Glucose" in this range.'
    );
  });

  it('keeps the newest days when a long history is cut short', async () => {
    const days = Array.from({ length: 400 }, (_, i) => ({
      id: `h${i}`,
      value: '50',
      entry_date: `2025-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      custom_categories: { id: 'k1', name: 'HRV', measurement_type: 'ms' },
    })).filter((row) => Number(row.entry_date.slice(5, 7)) <= 12);
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue(days);

    const result = (await tools.sparky_manage_checkin.execute!(
      { action: 'get_custom_metrics_history' },
      opts
    )) as string;

    const newest = days[days.length - 1]!.entry_date;
    expect(
      result.startsWith(`# Custom Metrics History\n\n## ${newest}\n`)
    ).toBe(true);
    expect(result).toContain('Older days were left out.');
    // The cut falls between whole lines, never inside one.
    const kept = result.split('\n\n---\n')[0]!;
    expect(
      kept.endsWith('- HRV: 50 ms') || /## \d{4}-\d{2}-\d{2}$/.test(kept)
    ).toBe(true);
    expect(result).not.toContain(`## ${days[0]!.entry_date}\n`);
  });

  it('leaves raw data series out of the biometrics history', async () => {
    vi.mocked(
      measurementService.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([]);
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDateRange
    ).mockResolvedValue([historyRows[1]!, historyRows[0]!]);

    const result = (await tools.sparky_manage_checkin.execute!(
      {
        action: 'get_biometrics_history',
        start_date: '2026-11-01',
        end_date: '2026-11-01',
        include_custom: true,
      },
      opts
    )) as string;

    expect(result).not.toContain('1780000000000');
    expect(result).toContain('"value":"(raw data series, not shown)"');
    expect(result).toContain('"value":"40.25"');
  });
});

describe('get_oral_care_summary', () => {
  it('reads the last 7 days by default and reports the goal and streak', async () => {
    vi.mocked(oralCareService.getHistory).mockResolvedValue({
      settings: { daily_target: 2, target_seconds: 120 },
      days: [
        {
          date: '2026-11-08',
          brushing_count: 2,
          brushing_seconds: 250,
          goal_met: true,
          other_count: 1,
        },
      ],
      streak: 4,
      best_streak: 9,
      recent_custom_labels: [],
    });
    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'get_oral_care_summary', end_date: '2026-11-08' },
      opts
    );
    expect(oralCareService.getHistory).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-11-02',
      '2026-11-08'
    );
    expect(String(result)).toContain('"daily_brushing_goal":2');
    expect(String(result)).toContain('"current_streak_days":4');
  });

  it('caps a long range at 366 days', async () => {
    vi.mocked(oralCareService.getHistory).mockResolvedValue({
      settings: { daily_target: 2, target_seconds: 120 },
      days: [],
      streak: 0,
      best_streak: 0,
      recent_custom_labels: [],
    });
    await tools.sparky_manage_checkin.execute!(
      {
        action: 'get_oral_care_summary',
        start_date: '2020-01-01',
        end_date: '2026-11-08',
      },
      opts
    );
    expect(vi.mocked(oralCareService.getHistory).mock.calls[0]![2]).toBe(
      '2025-11-08'
    );
  });
});

describe('list_immunizations', () => {
  const record = (over: Record<string, unknown> = {}) => ({
    id: 'i1',
    user_id: 'user-1',
    vaccine_name: 'Influenza',
    vaccine_code: null,
    administered_on: '2025-10-01',
    dose_number: null,
    lot_number: 'AB1',
    administered_by: 'Walgreens',
    site: null,
    next_due_on: '2026-10-01',
    notes: null,
    source: 'manual',
    created_at: '2025-10-01T10:00:00.000Z',
    updated_at: '2025-10-01T10:00:00.000Z',
    ...over,
  });

  it('lists the vaccines with how they stand against today', async () => {
    vi.mocked(listImmunizations).mockResolvedValue([
      record(),
      record({ id: 'i2', vaccine_name: 'Tdap', next_due_on: null }),
    ] as never);
    const result = String(
      await tools.sparky_manage_checkin.execute!(
        { action: 'list_immunizations' },
        opts
      )
    );
    expect(listImmunizations).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ limit: 201 }),
      'user-1'
    );
    expect(result).toContain('"count":2');
    expect(result).toContain('"vaccine":"Influenza"');
    expect(result).toContain('"given_on":"2025-10-01"');
    expect(result).toContain('"due_status":"overdue"');
    expect(result).toContain('"due_status":"none"');
  });

  it('gives no due status to a row whose vaccine has a later dose', async () => {
    vi.mocked(listImmunizations).mockResolvedValue([
      record({
        id: 'i2',
        administered_on: '2025-12-01',
        next_due_on: '2026-01-01',
        lot_number: 'LATER',
      }),
      record({
        id: 'i1',
        administered_on: '2025-10-01',
        next_due_on: '2025-11-01',
        lot_number: 'EARLIER',
      }),
    ] as never);
    const result = JSON.parse(
      String(
        await tools.sparky_manage_checkin.execute!(
          { action: 'list_immunizations' },
          opts
        )
      )
    ) as {
      immunizations: {
        lot_number: string;
        next_due_on: string;
        due_status: string;
      }[];
    };
    const byLot = Object.fromEntries(
      result.immunizations.map((r) => [r.lot_number, r])
    );
    expect(byLot.LATER?.due_status).toBe('overdue');
    expect(byLot.EARLIER).toMatchObject({
      next_due_on: '2025-11-01',
      due_status: 'none',
    });
  });

  it('judges due status from the whole history when the window is filtered', async () => {
    const october = record({
      id: 'oct',
      administered_on: '2025-10-01',
      next_due_on: '2025-11-01',
    });
    const december = record({
      id: 'dec',
      administered_on: '2025-12-01',
      next_due_on: null,
    });
    // The filtered window holds October only; a December dose lies outside it.
    vi.mocked(listImmunizations).mockResolvedValueOnce([october] as never);
    vi.mocked(latestImmunizationDays).mockResolvedValueOnce(
      new Map([['influenza', december.administered_on]])
    );
    const result = JSON.parse(
      String(
        await tools.sparky_manage_checkin.execute!(
          { action: 'list_immunizations', end_date: '2025-11-30' },
          opts
        )
      )
    ) as {
      count: number;
      immunizations: {
        given_on: string;
        next_due_on: string;
        due_status: string;
      }[];
    };
    expect(vi.mocked(listImmunizations)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(listImmunizations).mock.calls[0]![1]).toMatchObject({
      endDate: '2025-11-30',
    });
    expect(latestImmunizationDays).toHaveBeenCalledWith('user-1', 'user-1');
    expect(result.count).toBe(1);
    expect(result.immunizations[0]).toMatchObject({
      given_on: '2025-10-01',
      next_due_on: '2025-11-01',
      due_status: 'none',
    });
  });

  it('keeps a due date open when it is the newest dose, however long the history', async () => {
    // The newest dose of the vaccine is the displayed one: nothing supersedes it.
    vi.mocked(listImmunizations).mockResolvedValueOnce([
      record({ id: 'newest', administered_on: '2025-10-01' }),
    ] as never);
    vi.mocked(latestImmunizationDays).mockResolvedValueOnce(
      new Map([['influenza', '2025-10-01']])
    );
    const result = JSON.parse(
      String(
        await tools.sparky_manage_checkin.execute!(
          { action: 'list_immunizations', start_date: '2025-01-01' },
          opts
        )
      )
    ) as { immunizations: { due_status: string }[] };
    expect(result.immunizations[0]?.due_status).toBe('overdue');
  });

  it('says so when the list was cut off at 200', async () => {
    vi.mocked(listImmunizations).mockResolvedValue(
      Array.from({ length: 201 }, (_, index) =>
        record({ id: `i${index}`, vaccine_name: `Vaccine ${index}` })
      ) as never
    );
    const result = String(
      await tools.sparky_manage_checkin.execute!(
        { action: 'list_immunizations' },
        opts
      )
    );
    expect(vi.mocked(listImmunizations).mock.calls[0]![1]).toMatchObject({
      limit: 201,
    });
    expect(result).toContain('"count":200');
    expect(result).toContain('"truncated":true');
    expect(result).toContain('narrow start_date and end_date');
    expect(result).not.toContain('Vaccine 200');
  });

  it('does not say truncated for a short list', async () => {
    vi.mocked(listImmunizations).mockResolvedValue([record()] as never);
    const result = String(
      await tools.sparky_manage_checkin.execute!(
        { action: 'list_immunizations' },
        opts
      )
    );
    expect(result).not.toContain('truncated');
  });

  it('passes the day range through and refuses a reversed one', async () => {
    vi.mocked(listImmunizations).mockResolvedValue([] as never);
    await tools.sparky_manage_checkin.execute!(
      {
        action: 'list_immunizations',
        start_date: '2025-01-01',
        end_date: '2025-12-31',
      },
      opts
    );
    expect(vi.mocked(listImmunizations).mock.calls[0]![1]).toMatchObject({
      startDate: '2025-01-01',
      endDate: '2025-12-31',
    });
    const reversed = String(
      await tools.sparky_manage_checkin.execute!(
        {
          action: 'list_immunizations',
          start_date: '2026-01-01',
          end_date: '2025-01-01',
        },
        opts
      )
    );
    expect(reversed).toContain('start_date must not be after end_date');
  });
});

describe('blood pressure actions', () => {
  const view = {
    id: 'v1',
    timestamp: '2026-11-20T13:05:00.000Z',
    date: '2026-11-20',
    hour: 13,
    systolic: 122,
    diastolic: 79,
    pulse: 64,
    arm: 'left',
    bodyPosition: 'sitting',
    note: null,
    source: 'manual',
    category: 'stage1',
  } as const;

  it('logs a reading at the given time and reports its category', async () => {
    vi.mocked(bloodPressureService.logBloodPressure).mockResolvedValue({
      status: 'ok',
      reading: view,
    });
    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_blood_pressure',
        systolic_mmhg: 122,
        diastolic_mmhg: 79,
        pulse_bpm: 64,
        arm: 'left',
        taken_at: '2026-11-20T13:05:00.000Z',
      },
      opts
    );
    expect(bloodPressureService.logBloodPressure).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.any(String),
      new Date('2026-11-20T13:05:00.000Z'),
      expect.objectContaining({
        systolic_mmhg: 122,
        diastolic_mmhg: 79,
        pulse_bpm: 64,
        arm: 'left',
      })
    );
    expect(String(result)).toContain('122/79 mmHg');
    expect(String(result)).toContain('stage1');
  });

  it('infers the action from the values alone', async () => {
    vi.mocked(bloodPressureService.logBloodPressure).mockResolvedValue({
      status: 'ok',
      reading: view,
    });
    await tools.sparky_manage_checkin.execute!(
      { systolic_mmhg: 122, diastolic_mmhg: 79 },
      opts
    );
    expect(bloodPressureService.logBloodPressure).toHaveBeenCalled();
  });

  it('reads a reading with a note as blood pressure, not as a mood check-in', async () => {
    vi.mocked(bloodPressureService.logBloodPressure).mockClear();
    vi.mocked(bloodPressureService.logBloodPressure).mockResolvedValue({
      status: 'ok',
      reading: view,
    });
    const result = await tools.sparky_manage_checkin.execute!(
      { systolic_mmhg: 122, diastolic_mmhg: 79, notes: 'After breakfast' },
      opts
    );
    expect(bloodPressureService.logBloodPressure).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.any(String),
      expect.any(Date),
      expect.objectContaining({ note: 'After breakfast' })
    );
    expect(String(result)).toContain('122/79 mmHg');
    expect(String(result)).not.toContain('Error');
  });

  it('still reads a note without pressure values as a mood check-in', async () => {
    vi.mocked(bloodPressureService.logBloodPressure).mockClear();
    vi.mocked(moodRepository.createCheckin).mockResolvedValue(moodRow());
    await tools.sparky_manage_checkin.execute!(
      { notes: 'Feeling calm today' },
      opts
    );
    expect(moodRepository.createCheckin).toHaveBeenCalled();
    expect(bloodPressureService.logBloodPressure).not.toHaveBeenCalled();
  });

  it('refuses a reading whose systolic is not above diastolic', async () => {
    vi.mocked(bloodPressureService.logBloodPressure).mockClear();
    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'log_blood_pressure', systolic_mmhg: 80, diastolic_mmhg: 90 },
      opts
    );
    expect(String(result)).toContain('Systolic must be higher');
    expect(bloodPressureService.logBloodPressure).not.toHaveBeenCalled();
  });

  it('refuses a reading in the future', async () => {
    vi.mocked(bloodPressureService.logBloodPressure).mockClear();
    const result = await tools.sparky_manage_checkin.execute!(
      {
        action: 'log_blood_pressure',
        systolic_mmhg: 120,
        diastolic_mmhg: 80,
        taken_at: new Date(Date.now() + 86_400_000).toISOString(),
      },
      opts
    );
    expect(String(result)).toContain('not in the future');
    expect(bloodPressureService.logBloodPressure).not.toHaveBeenCalled();
  });

  it('says so when a reading already exists at that instant', async () => {
    vi.mocked(bloodPressureService.logBloodPressure).mockResolvedValue({
      status: 'duplicate',
    });
    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'log_blood_pressure', systolic_mmhg: 120, diastolic_mmhg: 80 },
      opts
    );
    expect(String(result)).toContain('already exists at this exact time');
  });

  it('summarises the last 30 days with averages and the disclaimer', async () => {
    vi.mocked(bloodPressureService.getBloodPressureRange).mockResolvedValue({
      readings: [view],
      summary: {
        overall: { systolic: 122, diastolic: 79, count: 1 },
        morning: null,
        evening: null,
        highest: { systolic: 122, diastolic: 79 },
        lowest: { systolic: 122, diastolic: 79 },
      },
      home: null,
    });
    const result = await tools.sparky_manage_checkin.execute!(
      { action: 'get_blood_pressure_summary', end_date: '2026-11-24' },
      opts
    );
    expect(bloodPressureService.getBloodPressureRange).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-10-26',
      '2026-11-24',
      expect.any(String)
    );
    expect(String(result)).toContain('"reading_count":1');
    expect(String(result)).toContain('not a diagnosis');
    expect(String(result)).toContain('"home_average":null');
  });
});

describe('date sent instead of entry_date', () => {
  // Through the published schema, which drops fields it does not know.
  const manage = (args: Record<string, unknown>) =>
    tools.sparky_manage_checkin.execute!(
      manageCheckinInput.parse(args) as never,
      opts
    );
  const DAY = '2026-06-01';

  it.each([
    { action: 'log_biometrics', weight: 80, weight_unit: 'kg' },
    { weight: 80, weight_unit: 'kg' },
  ])('logs measurements on date (%o)', async (call) => {
    vi.mocked(measurementService.upsertCheckInMeasurements).mockResolvedValue({
      id: 'ci-1',
    });
    await manage({ ...call, date: DAY });
    expect(measurementService.upsertCheckInMeasurements).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      DAY,
      { weight: 80 }
    );
  });

  it('logs blood pressure on date', async () => {
    vi.mocked(bloodPressureService.logBloodPressure).mockResolvedValue({
      status: 'duplicate',
    } as never);
    await manage({
      action: 'log_blood_pressure',
      systolic_mmhg: 120,
      diastolic_mmhg: 80,
      date: DAY,
    });
    expect(bloodPressureService.logBloodPressure).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      'UTC',
      new Date(`${DAY}T12:00:00Z`),
      expect.anything()
    );
  });

  it('refuses date on log_fasting, which goes by start_time', async () => {
    const result = await manage({
      action: 'log_fasting',
      start_time: '2026-06-02T18:00:00Z',
      date: DAY,
    });
    expect(result).toMatch(/^Error \[VALIDATION\]/);
  });

  it.each(['list_categories', 'get_fasting_status'])(
    'ignores date on %s, which takes no day',
    async (action) => {
      const result = await manage({ action, date: DAY });
      expect(result).not.toContain('Error [VALIDATION]');
    }
  );

  it('refuses date on a history, naming the fields it takes', async () => {
    const result = await manage({
      action: 'get_biometrics_history',
      date: DAY,
    });
    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(result).toContain('"date"');
    expect(result).toContain('start_date');
  });

  it('does not take a page size with date for a history request', async () => {
    const result = await manage({ date: DAY, limit: 5 });
    expect(result).toContain("'list_checkin_diary' accepts only: entry_date");
  });
});
