import { vi, beforeEach, describe, expect, it } from 'vitest';
import { buildMedicationTools } from '../ai/tools/medicationTools.js';
import { manageMedicationsInput } from '../ai/tools/schemas/medications.js';
import injectionRepository from '../models/injectionRepository.js';
import medicationRepository from '../models/medicationRepository.js';
import medicationEntryRepository from '../models/medicationEntryRepository.js';
import { MedicationEntryReferenceError } from '../utils/medicationEntryErrors.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';
import { canAccessUserData } from '../utils/permissionUtils.js';

vi.mock('../models/medicationRepository', () => ({
  default: {
    listMedications: vi.fn(),
    getMedicationById: vi.fn(),
    createMedication: vi.fn(),
    updateMedication: vi.fn(),
    deleteMedication: vi.fn(),
    addSchedule: vi.fn(),
    deleteSchedule: vi.fn(),
  },
}));
vi.mock('../models/medicationEntryRepository', () => ({
  default: {
    createEntry: vi.fn(),
    listEntriesWithInjections: vi.fn(),
    updateEntry: vi.fn(),
    deleteEntry: vi.fn(),
  },
}));
vi.mock('../models/injectionRepository', () => ({
  default: {
    createInjection: vi.fn(),
    listInjections: vi.fn(),
  },
}));
vi.mock('../services/customNutrientService.js', () => ({
  default: {
    getCustomNutrients: vi.fn(async () => [{ name: 'Vitamin D', unit: 'µg' }]),
  },
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));
vi.mock('../utils/permissionUtils.js', () => ({
  canAccessUserData: vi.fn(async () => true),
}));
vi.mock('../db/poolManager.js', () => ({
  actorUserIdFor: (userId: string) => userId,
}));

const opts = toolOpts;
const MED_ID = '123e4567-e89b-12d3-a456-426614174000';
const SCHEDULE_ID = '223e4567-e89b-12d3-a456-426614174000';
const DB_ERROR_TEXT =
  'Error [DB_ERROR]: A database error occurred.\n\nSuggestion: Do NOT retry the same call — it will fail the same way. Tell the user what failed and stop.';

let tools: ReturnType<typeof buildMedicationTools>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(canAccessUserData).mockResolvedValue(true);
  tools = buildMedicationTools('user-1', 'UTC');
});

describe('sparky_manage_medications nutrition writes need diary access', () => {
  beforeEach(() => {
    vi.mocked(canAccessUserData).mockResolvedValue(false);
  });

  it('create_medication drops the nutrients and dose of a supplement but keeps the rest', async () => {
    vi.mocked(medicationRepository.createMedication).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Multivitamin',
      strength_value: null,
      strength_unit: null,
      is_active: true,
    });

    await tools.sparky_manage_medications.execute!(
      {
        action: 'create_medication',
        name: 'Multivitamin',
        is_supplement: true,
        dose_amount: 2,
        nutrients: { vitamin_c: 90 },
        notes: 'with food',
      },
      opts
    );

    const sent = vi.mocked(medicationRepository.createMedication).mock
      .calls[0]![1] as Record<string, unknown>;
    expect(sent['nutrients']).toBeUndefined();
    expect(sent['dose_amount']).toBeUndefined();
    expect(sent['is_supplement']).toBe(true);
    expect(sent['notes']).toBe('with food');
  });

  it('update_medication drops the nutrients, flag and dose of a supplement', async () => {
    vi.mocked(medicationRepository.getMedicationById).mockResolvedValue({
      id: MED_ID,
      is_supplement: true,
    } as never);
    vi.mocked(medicationRepository.updateMedication).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Multivitamin',
      strength_value: null,
      strength_unit: null,
      is_active: true,
    });

    await tools.sparky_manage_medications.execute!(
      {
        action: 'update_medication',
        medication_id: MED_ID,
        nutrients: { vitamin_c: 90 },
        dose_amount: 3,
        notes: 'new note',
      },
      opts
    );

    const sent = vi.mocked(medicationRepository.updateMedication).mock
      .calls[0]![2] as Record<string, unknown>;
    expect(sent['nutrients']).toBeUndefined();
    expect(sent['dose_amount']).toBeUndefined();
    expect(sent['notes']).toBe('new note');
  });

  it('lets someone with diary access (the owner) write them', async () => {
    vi.mocked(canAccessUserData).mockResolvedValue(true);
    vi.mocked(medicationRepository.createMedication).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Multivitamin',
      strength_value: null,
      strength_unit: null,
      is_active: true,
    });
    await tools.sparky_manage_medications.execute!(
      {
        action: 'create_medication',
        name: 'Multivitamin',
        is_supplement: true,
        nutrients: { vitamin_c: 90 },
      },
      opts
    );
    expect(medicationRepository.createMedication).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ nutrients: { vitamin_c: 90 } })
    );
  });
});

describe('sparky_manage_medications supplement nutrients', () => {
  it('create_medication passes the nutrients of one serving through', async () => {
    vi.mocked(medicationRepository.createMedication).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Multivitamin',
      strength_value: null,
      strength_unit: null,
      is_active: true,
    });

    await tools.sparky_manage_medications.execute!(
      {
        action: 'create_medication',
        name: 'Multivitamin',
        is_supplement: true,
        nutrients: { vitamin_c: 90, custom_nutrients: { 'Vitamin D': 25 } },
      },
      opts
    );

    expect(medicationRepository.createMedication).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        is_supplement: true,
        nutrients: { vitamin_c: 90, custom_nutrients: { 'Vitamin D': 25 } },
      })
    );
  });

  it('create_medication refuses a nutrient the app does not know', async () => {
    const result = await tools.sparky_manage_medications.execute!(
      {
        action: 'create_medication',
        name: 'Multivitamin',
        nutrients: { unobtainium: 1 } as never,
      },
      opts
    );
    expect(String(result)).toMatch(/error/i);
    expect(medicationRepository.createMedication).not.toHaveBeenCalled();
  });

  it('get_medication lists the nutrients of a supplement', async () => {
    vi.mocked(medicationRepository.getMedicationById).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Multivitamin',
      strength_value: null,
      strength_unit: null,
      dose_amount: null,
      dose_unit: null,
      is_active: true,
      is_glp1: false,
      is_supplement: true,
      nutrients: { vitamin_c: 90, custom_nutrients: { 'Vitamin D': 25 } },
      reason_text: null,
      notes: null,
      schedules: [],
    });

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'get_medication', medication_id: MED_ID },
      opts
    );
    expect(String(result)).toContain('Type: Supplement');
    expect(String(result)).toContain('vitamin_c 90');
    expect(String(result)).toContain('Vitamin D 25');
  });

  it('shows schedule doses in the medication unit, not always mg', async () => {
    vi.mocked(medicationRepository.getMedicationById).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Fish oil',
      strength_value: null,
      strength_unit: null,
      dose_amount: null,
      dose_unit: 'capsule',
      is_active: true,
      is_glp1: false,
      reason_text: null,
      notes: null,
      schedules: [
        {
          time_of_day: '08:00',
          active: true,
          dose_amount: 2,
          prn_reason: null,
        },
      ],
    });
    const result = await tools.sparky_manage_medications.execute!(
      { action: 'get_medication', medication_id: MED_ID },
      opts
    );
    expect(String(result)).toContain('2 capsule');
    expect(String(result)).not.toContain('2 mg');
  });

  const medWithSchedule = (unit: { dose_unit: string | null }) => ({
    id: MED_ID,
    display_name: null,
    name: 'Fish oil',
    strength_value: null,
    strength_unit: null,
    dose_amount: null,
    ...unit,
    is_active: true,
    is_glp1: false,
    reason_text: null,
    notes: null,
    schedules: [
      {
        id: 'sched-1',
        schedule_type_id: 'daily',
        time_of_day: '08:00',
        active: true,
        dose_amount: 2,
        prn_reason: null,
      },
    ],
  });

  it('list_schedules shows the dose in the medication unit too', async () => {
    vi.mocked(medicationRepository.getMedicationById).mockResolvedValue(
      medWithSchedule({ dose_unit: 'capsule' })
    );
    const result = await tools.sparky_manage_medications.execute!(
      { action: 'list_schedules', medication_id: MED_ID },
      opts
    );
    expect(String(result)).toContain('| 2 capsule');
  });

  it('names no unit for a schedule dose when the medication has none', async () => {
    vi.mocked(medicationRepository.getMedicationById).mockResolvedValue(
      medWithSchedule({ dose_unit: null })
    );
    for (const action of ['get_medication', 'list_schedules'] as const) {
      const result = String(
        await tools.sparky_manage_medications.execute!(
          { action, medication_id: MED_ID },
          opts
        )
      );
      expect(result).toContain('| 2');
      expect(result).not.toContain('2 mg');
    }
  });
});

describe('sparky_manage_medications create/update/delete + schedules', () => {
  it('create_medication confirms with label and id', async () => {
    vi.mocked(medicationRepository.createMedication).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Sertraline',
      strength_value: 50,
      strength_unit: 'mg',
      is_active: true,
    });

    const result = await tools.sparky_manage_medications.execute!(
      {
        action: 'create_medication',
        name: 'Sertraline',
        strength_value: 50,
        strength_unit: 'mg',
      },
      opts
    );

    expect(result).toBe(
      `✅ Medication **Sertraline** — 50mg created (ID: ${MED_ID}).`
    );
    expect(medicationRepository.createMedication).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ name: 'Sertraline', strength_value: 50 })
    );
  });

  it('create_medication is inferred from name without an action', async () => {
    vi.mocked(medicationRepository.createMedication).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Omega',
      strength_value: null,
      strength_unit: null,
      is_active: true,
    });

    const result = await tools.sparky_manage_medications.execute!(
      { name: 'Omega' },
      opts
    );

    expect(result).toBe(`✅ Medication **Omega** created (ID: ${MED_ID}).`);
  });

  it('create_medication rejects a missing name', async () => {
    const result = await tools.sparky_manage_medications.execute!(
      { action: 'create_medication' },
      opts
    );

    expect(result).toContain('Error [VALIDATION]');
    expect(medicationRepository.createMedication).not.toHaveBeenCalled();
  });

  it('update_medication confirms the updated label', async () => {
    vi.mocked(medicationRepository.updateMedication).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Bupropion XL',
      strength_value: 300,
      strength_unit: 'mg',
      is_active: true,
    });

    const result = await tools.sparky_manage_medications.execute!(
      {
        action: 'update_medication',
        medication_id: MED_ID,
        strength_value: 300,
      },
      opts
    );

    expect(result).toBe('✅ Medication **Bupropion XL** — 300mg updated.');
  });

  it('update_medication passes null through to clear a field', async () => {
    vi.mocked(medicationRepository.updateMedication).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Bupropion XL',
      strength_value: 300,
      strength_unit: 'mg',
      is_active: true,
    });

    await tools.sparky_manage_medications.execute!(
      {
        action: 'update_medication',
        medication_id: MED_ID,
        reason_text: null,
      },
      opts
    );

    expect(medicationRepository.updateMedication).toHaveBeenCalledWith(
      'user-1',
      MED_ID,
      expect.objectContaining({ reason_text: null })
    );
  });

  it('update_medication returns NOT_FOUND when the med is missing', async () => {
    vi.mocked(medicationRepository.updateMedication).mockResolvedValue(null);

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'update_medication', medication_id: MED_ID, is_active: false },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Medication with ID '${MED_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });

  it('delete_medication confirms deletion', async () => {
    vi.mocked(medicationRepository.deleteMedication).mockResolvedValue(true);

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'delete_medication', medication_id: MED_ID },
      opts
    );

    expect(result).toBe('✅ Medication deleted.');
  });

  it('delete_medication returns NOT_FOUND when nothing was deleted', async () => {
    vi.mocked(medicationRepository.deleteMedication).mockResolvedValue(false);

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'delete_medication', medication_id: MED_ID },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Medication with ID '${MED_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });

  it('add_schedule confirms with type, time, and id', async () => {
    vi.mocked(medicationRepository.addSchedule).mockResolvedValue({
      id: SCHEDULE_ID,
      schedule_type_id: 'daily',
      time_of_day: '13:00',
      dose_amount: null,
      active: true,
      prn_reason: null,
    });

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'add_schedule', medication_id: MED_ID, time_of_day: '13:00' },
      opts
    );

    expect(result).toBe(
      `✅ Schedule added (daily at 13:00, ID: ${SCHEDULE_ID}).`
    );
    expect(medicationRepository.addSchedule).toHaveBeenCalledWith(
      'user-1',
      MED_ID,
      expect.objectContaining({
        schedule_type_id: 'daily',
        time_of_day: '13:00',
      })
    );
  });

  it('add_schedule is inferred from time_of_day and defaults type to daily', async () => {
    vi.mocked(medicationRepository.addSchedule).mockResolvedValue({
      id: SCHEDULE_ID,
      schedule_type_id: 'daily',
      time_of_day: '18:00',
      dose_amount: null,
      active: true,
      prn_reason: null,
    });

    const result = await tools.sparky_manage_medications.execute!(
      { medication_id: MED_ID, time_of_day: '18:00' },
      opts
    );

    expect(result).toBe(
      `✅ Schedule added (daily at 18:00, ID: ${SCHEDULE_ID}).`
    );
  });

  it('list_schedules renders each schedule for the medication', async () => {
    vi.mocked(medicationRepository.getMedicationById).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Sertraline',
      strength_value: 50,
      strength_unit: 'mg',
      is_active: true,
      dose_amount: null,
      dose_unit: null,
      is_glp1: false,
      reason_text: null,
      notes: null,
      schedules: [
        {
          id: SCHEDULE_ID,
          schedule_type_id: 'daily',
          time_of_day: '13:00',
          dose_amount: null,
          active: true,
          prn_reason: null,
        },
      ] as unknown as MedicationDetailScheduleShape,
    });

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'list_schedules', medication_id: MED_ID },
      opts
    );

    expect(result).toBe(
      '# Schedules for Sertraline\n\n' +
        `**13:00** (daily)\n  ID: ${SCHEDULE_ID}`
    );
  });

  it('list_schedules returns NOT_FOUND when the med is missing', async () => {
    vi.mocked(medicationRepository.getMedicationById).mockResolvedValue(null);

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'list_schedules', medication_id: MED_ID },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Medication with ID '${MED_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });

  it('delete_schedule confirms deletion', async () => {
    vi.mocked(medicationRepository.deleteSchedule).mockResolvedValue(true);

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'delete_schedule', schedule_id: SCHEDULE_ID },
      opts
    );

    expect(result).toBe('✅ Schedule deleted.');
  });

  it('delete_schedule is inferred from schedule_id', async () => {
    vi.mocked(medicationRepository.deleteSchedule).mockResolvedValue(true);

    const result = await tools.sparky_manage_medications.execute!(
      { schedule_id: SCHEDULE_ID },
      opts
    );

    expect(result).toBe('✅ Schedule deleted.');
  });

  it('delete_schedule returns NOT_FOUND when nothing was deleted', async () => {
    vi.mocked(medicationRepository.deleteSchedule).mockResolvedValue(false);

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'delete_schedule', schedule_id: SCHEDULE_ID },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Schedule with ID '${SCHEDULE_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });

  it('returns DB_ERROR when the repository throws', async () => {
    vi.mocked(medicationRepository.createMedication).mockRejectedValue(
      new Error('boom')
    );

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'create_medication', name: 'Sertraline' },
      opts
    );

    expect(result).toBe(DB_ERROR_TEXT);
  });
});

type MedicationDetailScheduleShape = {
  time_of_day: string | null;
  active: boolean | null;
  dose_amount: number | null;
  prn_reason: string | null;
}[];

describe('sparky_manage_medications log', () => {
  it("says the medication was not found when it is not the caller's", async () => {
    vi.mocked(medicationEntryRepository.createEntry).mockRejectedValue(
      new MedicationEntryReferenceError('medication_not_found')
    );

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'log', medication_id: MED_ID, status: 'taken' },
      opts
    );

    expect(result).toContain('Error [NOT_FOUND]');
    expect(result).toContain(MED_ID);
  });

  const loggedEntry = {
    status: 'taken',
    dose_amount_snapshot: null,
    dose_unit_snapshot: null,
    med_name_snapshot: 'Metformin',
    entry_date: '2026-10-14',
  };

  it('logs the dose against the slot it names (#4036)', async () => {
    vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue(
      loggedEntry as never
    );

    const result = await tools.sparky_manage_medications.execute!(
      {
        action: 'log',
        medication_id: MED_ID,
        schedule_id: SCHEDULE_ID,
        status: 'taken',
        taken_at: '2026-10-14T10:30:00Z',
      },
      opts
    );

    expect(medicationEntryRepository.createEntry).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        medication_id: MED_ID,
        schedule_id: SCHEDULE_ID,
        status: 'taken',
      })
    );
    expect(String(result)).toContain('Dose logged');
  });

  it('leaves the slot out when none is named', async () => {
    vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue(
      loggedEntry as never
    );

    await tools.sparky_manage_medications.execute!(
      { action: 'log', medication_id: MED_ID, status: 'taken' },
      opts
    );

    expect(
      vi.mocked(medicationEntryRepository.createEntry).mock.calls[0]?.[1]
    ).not.toHaveProperty('schedule_id');
  });

  it('reads a schedule id with dose details as a log, not a schedule delete', async () => {
    vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue(
      loggedEntry as never
    );

    await tools.sparky_manage_medications.execute!(
      { medication_id: MED_ID, schedule_id: SCHEDULE_ID, status: 'taken' },
      opts
    );

    expect(medicationRepository.deleteSchedule).not.toHaveBeenCalled();
    expect(medicationEntryRepository.createEntry).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ schedule_id: SCHEDULE_ID })
    );
  });

  it("says the slot was not found when it is not the medication's", async () => {
    vi.mocked(medicationEntryRepository.createEntry).mockRejectedValue(
      new MedicationEntryReferenceError('schedule_mismatch')
    );

    const result = await tools.sparky_manage_medications.execute!(
      {
        action: 'log',
        medication_id: MED_ID,
        schedule_id: SCHEDULE_ID,
        status: 'taken',
      },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Schedule with ID '${SCHEDULE_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });

  it('get_medication shows each slot id, for logging against it', async () => {
    vi.mocked(medicationRepository.getMedicationById).mockResolvedValue({
      id: MED_ID,
      display_name: null,
      name: 'Metformin',
      strength_value: null,
      strength_unit: null,
      dose_amount: null,
      dose_unit: 'tablet',
      is_active: true,
      is_glp1: false,
      reason_text: null,
      notes: null,
      schedules: [
        {
          id: SCHEDULE_ID,
          time_of_day: '10:30',
          active: true,
          dose_amount: null,
          prn_reason: null,
        },
      ],
    } as never);

    const result = await tools.sparky_manage_medications.execute!(
      { action: 'get_medication', medication_id: MED_ID },
      opts
    );

    expect(String(result)).toContain(`- 10:30 | ID: ${SCHEDULE_ID}`);
  });
});

describe('supplement nutrients in tool output', () => {
  it('lists each nutrient per serving with its unit', async () => {
    vi.mocked(medicationRepository.listMedications).mockResolvedValue([
      {
        id: MED_ID,
        name: 'Multivitamin',
        is_active: true,
        nutrients: {
          calcium: 200,
          protein: 1,
          custom_nutrients: { 'Vitamin D': 25 },
        },
      },
    ]);
    const output = await buildMedicationTools('user-1', 'UTC')
      .sparky_manage_medications.execute!({ action: 'list_medications' }, opts);

    expect(output).toContain(
      'Nutrients per serving: calcium 200 mg, protein 1 g, Vitamin D 25 µg'
    );
  });
});

describe('date sent instead of entry_date', () => {
  // Through the published schema, which drops fields it does not know.
  const manage = (args: Record<string, unknown>) =>
    tools.sparky_manage_medications.execute!(
      manageMedicationsInput.parse(args) as never,
      opts
    );
  const DAY = '2026-06-01';
  const ENTRY_ID = '323e4567-e89b-12d3-a456-426614174000';

  it('logs the dose on date', async () => {
    vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue({
      status: 'taken',
      med_name_snapshot: 'Metformin',
      entry_date: DAY,
    } as never);
    await manage({
      action: 'log',
      medication_id: MED_ID,
      status: 'taken',
      date: DAY,
    });
    expect(medicationEntryRepository.createEntry).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ entry_date: DAY })
    );
  });

  it('logs the injection on date', async () => {
    vi.mocked(injectionRepository.createInjection).mockResolvedValue({
      dose_mg: 5,
      entry_date: DAY,
    } as never);
    await manage({
      action: 'log_injection',
      medication_id: MED_ID,
      dose_mg: 5,
      date: DAY,
    });
    expect(injectionRepository.createInjection).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ entry_date: DAY })
    );
  });

  it('moves an entry to date without an action instead of deleting it', async () => {
    vi.mocked(medicationEntryRepository.updateEntry).mockResolvedValue({
      status: 'taken',
      med_name_snapshot: 'Metformin',
      entry_date: DAY,
    } as never);
    await manage({ entry_id: ENTRY_ID, date: DAY });
    expect(medicationEntryRepository.deleteEntry).not.toHaveBeenCalled();
    expect(medicationEntryRepository.updateEntry).toHaveBeenCalledWith(
      'user-1',
      ENTRY_ID,
      expect.objectContaining({ entry_date: DAY })
    );
  });

  it.each([{ date: DAY }, { entry_date: DAY }])(
    'puts the time of a dose or injection on its day (%o)',
    async (day) => {
      vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue({
        entry_date: DAY,
      } as never);
      vi.mocked(injectionRepository.createInjection).mockResolvedValue({
        entry_date: DAY,
      } as never);
      await manage({
        action: 'log',
        medication_id: MED_ID,
        status: 'taken',
        ...day,
      });
      await manage({
        action: 'log_injection',
        medication_id: MED_ID,
        dose_mg: 5,
        ...day,
      });
      const [, dose] = vi.mocked(medicationEntryRepository.createEntry).mock
        .calls[0];
      const [, injection] = vi.mocked(injectionRepository.createInjection).mock
        .calls[0];
      expect(dose.taken_at).toBe(`${DAY}T12:00:00.000Z`);
      // Noon is a guess, which Apple Health matching must not trust.
      expect(dose.custom_fields).toEqual({ assumed_taken_at: dose.taken_at });
      expect(injection.injected_at).toBe(`${DAY}T12:00:00.000Z`);
    }
  );

  it('does not mark the time of a dose logged for today as a guess', async () => {
    vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue({
      entry_date: DAY,
    } as never);
    await manage({ action: 'log', medication_id: MED_ID, status: 'taken' });
    const [, dose] = vi.mocked(medicationEntryRepository.createEntry).mock
      .calls[0];
    expect(dose.custom_fields).toBeUndefined();
  });

  it('keeps a taken_at that is given', async () => {
    vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue({
      entry_date: DAY,
    } as never);
    await manage({
      action: 'log',
      medication_id: MED_ID,
      status: 'taken',
      date: DAY,
      taken_at: `${DAY}T07:30:00Z`,
    });
    expect(medicationEntryRepository.createEntry).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ taken_at: `${DAY}T07:30:00Z` })
    );
  });

  it('still deletes an entry by id when a date comes along', async () => {
    vi.mocked(medicationEntryRepository.deleteEntry).mockResolvedValue(
      true as never
    );
    const result = await manage({
      action: 'delete_entry',
      entry_id: ENTRY_ID,
      date: DAY,
    });
    expect(result).not.toContain('Error [');
    expect(medicationEntryRepository.deleteEntry).toHaveBeenCalled();
  });
});
