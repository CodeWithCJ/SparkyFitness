import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HEALTH_TYPE_HANDLERS,
  type HealthEntryContext,
} from '../services/healthDataHandlers.js';
import medicationRepository from '../models/medicationRepository.js';
import medicationEntryRepository from '../models/medicationEntryRepository.js';

vi.mock('../models/medicationRepository.js', () => ({
  default: {
    findSyncedMedication: vi.fn(),
    upsertSyncedMedication: vi.fn(),
  },
}));

vi.mock('../models/medicationEntryRepository.js', () => ({
  default: {
    upsertSyncedEntry: vi.fn(),
    deleteSyncedEntry: vi.fn(),
  },
}));

const findSyncedMedication = vi.mocked(
  medicationRepository.findSyncedMedication
);
const upsertSyncedMedication = vi.mocked(
  medicationRepository.upsertSyncedMedication
);
const upsertSyncedEntry = vi.mocked(
  medicationEntryRepository.upsertSyncedEntry
);
const deleteSyncedEntry = vi.mocked(
  medicationEntryRepository.deleteSyncedEntry
);

const ctx = {
  userId: 'user-1',
  actingUserId: 'user-1',
  getSleepContext: vi.fn(),
  processSleepEntry: vi.fn(),
  resolveCategory: vi.fn(),
  legacyWorkoutSetMinutes: false,
  parsedDate: '2026-12-13',
  entryTimestamp: '2026-12-13T08:03:00.000Z',
  entryHour: 8,
} as unknown as HealthEntryContext;

const medicationRow = {
  id: 'med-1',
  user_id: 'user-1',
  name: 'Metformin 500 MG Oral Tablet',
  display_name: 'Metformin',
  is_supplement: false,
  nutrients: null,
  dose_amount: 1,
  dose_unit: 'tablet',
  source: 'apple_health',
  source_id: 'concept-1',
};

const medicationEntry = {
  type: 'Medication',
  source: 'apple_health',
  source_id: 'concept-1',
  name: 'Metformin 500 MG Oral Tablet',
  nickname: 'Metformin',
  general_form: 'tablet',
  rxnorm_rxcui: '861007',
  has_schedule: true,
  is_archived: false,
  timestamp: '2026-12-13T08:00:00.000Z',
};

const doseEntry = {
  type: 'MedicationDose',
  source: 'apple_health',
  source_id: 'dose-uuid-1',
  medication_source_id: 'concept-1',
  medication_name: 'Metformin',
  log_status: 'taken',
  schedule_type: 'scheduled',
  scheduled_for: '2026-12-13T08:00:00.000Z',
  taken_at: '2026-12-13T08:03:00.000Z',
  dose_quantity: 1,
  dose_unit: 'tablet',
  timestamp: '2026-12-13T08:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  findSyncedMedication.mockResolvedValue(medicationRow);
  upsertSyncedMedication.mockResolvedValue(medicationRow);
  upsertSyncedEntry.mockResolvedValue({
    id: 'entry-1',
    source_id: 'dose-uuid-1',
  });
  deleteSyncedEntry.mockResolvedValue(true);
});

describe('Medication handler', () => {
  it('creates the row from the Apple fields, without schedules', async () => {
    const outcome = await HEALTH_TYPE_HANDLERS.Medication.handle(
      medicationEntry,
      ctx
    );

    expect(outcome.status).toBe('success');
    expect(upsertSyncedMedication).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        source: 'apple_health',
        source_id: 'concept-1',
        name: 'Metformin 500 MG Oral Tablet',
        display_name: 'Metformin',
        type_id: 'tablet',
        rxnorm_rxcui: '861007',
        is_active: true,
        has_schedule: true,
      })
    );
  });

  it('follows Apple’s archive state', async () => {
    await HEALTH_TYPE_HANDLERS.Medication.handle(
      { ...medicationEntry, is_archived: true },
      ctx
    );
    expect(upsertSyncedMedication).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ is_active: false })
    );
  });

  it('maps an unknown form to other', async () => {
    await HEALTH_TYPE_HANDLERS.Medication.handle(
      { ...medicationEntry, general_form: 'mystery' },
      ctx
    );
    expect(upsertSyncedMedication).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ type_id: 'other' })
    );
  });

  it('rejects a record without a name or source id', async () => {
    const outcome = await HEALTH_TYPE_HANDLERS.Medication.handle(
      { ...medicationEntry, name: '  ' },
      ctx
    );
    expect(outcome.status).toBe('error');
    expect(upsertSyncedMedication).not.toHaveBeenCalled();
  });
});

describe('MedicationDose handler', () => {
  it('stores a scheduled taken dose with its own timeframe and provider id', async () => {
    const outcome = await HEALTH_TYPE_HANDLERS.MedicationDose.handle(
      doseEntry,
      ctx
    );

    expect(outcome.status).toBe('success');
    expect(upsertSyncedEntry).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        medication_id: 'med-1',
        status: 'taken',
        taken_at: '2026-12-13T08:03:00.000Z',
        scheduled_for: '2026-12-13T08:00:00.000Z',
        entry_date: '2026-12-13',
        source: 'apple_health',
        source_id: 'dose-uuid-1',
        dose_amount_snapshot: 1,
        dose_unit_snapshot: 'tablet',
        med_name_snapshot: 'Metformin',
      })
    );
  });

  it('stores an as-needed dose as prn_taken', async () => {
    await HEALTH_TYPE_HANDLERS.MedicationDose.handle(
      { ...doseEntry, schedule_type: 'as_needed' },
      ctx
    );
    expect(upsertSyncedEntry).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ status: 'prn_taken' })
    );
  });

  it('removes the row when Apple reports the dose was undone', async () => {
    const outcome = await HEALTH_TYPE_HANDLERS.MedicationDose.handle(
      { ...doseEntry, log_status: 'not_logged' },
      ctx
    );

    expect(outcome.status).toBe('success');
    expect(deleteSyncedEntry).toHaveBeenCalledWith(
      'user-1',
      'apple_health',
      'dose-uuid-1'
    );
    expect(upsertSyncedEntry).not.toHaveBeenCalled();
  });

  it('skips a reminder the person never answered', async () => {
    const outcome = await HEALTH_TYPE_HANDLERS.MedicationDose.handle(
      { ...doseEntry, log_status: 'not_interacted' },
      ctx
    );

    expect(outcome.status).toBe('skipped');
    expect(upsertSyncedEntry).not.toHaveBeenCalled();
    expect(deleteSyncedEntry).not.toHaveBeenCalled();
  });

  it('keeps a manual dose that came first and records the Apple sample', async () => {
    upsertSyncedEntry.mockResolvedValue({
      id: 'entry-1',
      source_id: null,
      custom_fields: { consumed_source_id: 'dose-uuid-1' },
    });

    const outcome = await HEALTH_TYPE_HANDLERS.MedicationDose.handle(
      doseEntry,
      ctx
    );

    expect(outcome.status).toBe('skipped');
    expect(upsertSyncedEntry).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ source_id: 'dose-uuid-1' })
    );
  });

  it('keeps an imported dose half an hour apart from a manual one', async () => {
    const outcome = await HEALTH_TYPE_HANDLERS.MedicationDose.handle(
      doseEntry,
      ctx
    );

    expect(outcome.status).toBe('success');
    expect(upsertSyncedEntry).toHaveBeenCalled();
  });

  it('creates the medication when a dose arrives before it', async () => {
    findSyncedMedication.mockResolvedValue(null);

    await HEALTH_TYPE_HANDLERS.MedicationDose.handle(doseEntry, ctx);

    expect(upsertSyncedMedication).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        source_id: 'concept-1',
        name: 'Metformin',
      })
    );
    expect(upsertSyncedEntry).toHaveBeenCalled();
  });

  it('skips a dose whose medication is unknown and unnamed', async () => {
    findSyncedMedication.mockResolvedValue(null);

    const outcome = await HEALTH_TYPE_HANDLERS.MedicationDose.handle(
      { ...doseEntry, medication_name: undefined },
      ctx
    );

    expect(outcome.status).toBe('skipped');
    expect(upsertSyncedEntry).not.toHaveBeenCalled();
  });

  it('snapshots a supplement’s nutrient payload on its imported dose', async () => {
    findSyncedMedication.mockResolvedValue({
      ...medicationRow,
      is_supplement: true,
      nutrients: { protein: 2 },
    });

    await HEALTH_TYPE_HANDLERS.MedicationDose.handle(doseEntry, ctx);

    expect(upsertSyncedEntry).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ nutrients_snapshot: { protein: 2 } })
    );
  });

  it('rejects a dose without a provider record id', async () => {
    const outcome = await HEALTH_TYPE_HANDLERS.MedicationDose.handle(
      { ...doseEntry, source_id: undefined },
      ctx
    );

    expect(outcome.status).toBe('error');
    expect(upsertSyncedEntry).not.toHaveBeenCalled();
  });
});
