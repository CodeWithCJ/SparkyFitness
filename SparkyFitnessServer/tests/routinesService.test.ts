import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../models/measurementRepository.js', () => ({
  default: {
    getCustomCategories: vi.fn(),
    getCustomCategoryOwnerId: vi.fn(),
    createCustomCategory: vi.fn(),
    updateCustomCategory: vi.fn(),
  },
  WATER_ENTRY_CLIENT_ID_INDEX: 'idx_water_intake_entries_client_id',
}));
vi.mock('../models/habitRepository.js', () => ({
  default: {
    listHabits: vi.fn(),
    upsertHabitLog: vi.fn(),
    getHabitHistory: vi.fn(),
    getRoutinesForDay: vi.fn(),
    getRoutineForDay: vi.fn(),
  },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));

import measurementRepository from '../models/measurementRepository.js';
import habitRepository from '../models/habitRepository.js';
import measurementService from '../services/measurementService.js';
import { ValidationError } from '../utils/errors.js';

const USER_ID = 'user-1';
const ROUTINE_ID = '123e4567-e89b-12d3-a456-426614174000';
const ROUTINE_FIELDS = {
  is_routine: true,
  routine_group: 'Care',
  notes: 'Twice a day',
  schedule_type: 'specific_days' as const,
  schedule_days_of_week: [1, 3, 5],
  schedule_start_date: '2026-06-20',
  reminder_times: ['08:00', '21:00'],
};

describe('measurementService routine category validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(measurementRepository.getCustomCategoryOwnerId).mockResolvedValue(
      USER_ID
    );
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      { id: 'cat-1', name: 'brush_teeth', data_type: 'boolean' },
    ] as never);
    vi.mocked(measurementRepository.createCustomCategory).mockResolvedValue({
      id: 'cat-1',
      created: true,
      category: { id: 'cat-1' },
    } as never);
    vi.mocked(measurementRepository.updateCustomCategory).mockResolvedValue({
      id: 'cat-1',
      is_routine: true,
    } as never);
  });

  it('creates a routine with all routine fields', async () => {
    await measurementService.createCustomCategory(USER_ID, USER_ID, {
      user_id: USER_ID,
      created_by_user_id: USER_ID,
      name: 'brush_teeth',
      display_name: 'Brush teeth',
      frequency: 'Daily',
      measurement_type: 'unit',
      data_type: 'boolean',
      ...ROUTINE_FIELDS,
    });

    expect(measurementRepository.createCustomCategory).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'brush_teeth',
        data_type: 'boolean',
        ...ROUTINE_FIELDS,
      })
    );
  });

  it('refuses a routine on a numeric category', async () => {
    await expect(
      measurementService.createCustomCategory(USER_ID, USER_ID, {
        user_id: USER_ID,
        created_by_user_id: USER_ID,
        name: 'weight_check',
        frequency: 'Daily',
        measurement_type: 'kg',
        data_type: 'numeric',
        is_routine: true,
      })
    ).rejects.toThrow(ValidationError);
    expect(measurementRepository.createCustomCategory).not.toHaveBeenCalled();
  });

  it('refuses a reproductive category as a routine', async () => {
    await expect(
      measurementService.createCustomCategory(USER_ID, USER_ID, {
        user_id: USER_ID,
        created_by_user_id: USER_ID,
        name: 'menstruation_flow',
        frequency: 'Daily',
        measurement_type: 'unit',
        data_type: 'boolean',
        is_routine: true,
      })
    ).rejects.toThrow(/reproductive custom category cannot be a routine/);
    expect(measurementRepository.createCustomCategory).not.toHaveBeenCalled();
  });

  it('refuses a specific-days routine without weekdays', async () => {
    await expect(
      measurementService.createCustomCategory(USER_ID, USER_ID, {
        user_id: USER_ID,
        created_by_user_id: USER_ID,
        name: 'shave',
        frequency: 'Daily',
        measurement_type: 'unit',
        data_type: 'boolean',
        is_routine: true,
        schedule_type: 'specific_days',
      })
    ).rejects.toThrow(/weekdays/);
    expect(measurementRepository.createCustomCategory).not.toHaveBeenCalled();
  });

  it('passes explicit nulls to clear routine fields and omits untouched keys', async () => {
    await measurementService.updateCustomCategory(USER_ID, 'cat-1', {
      routine_group: null,
      schedule_type: null,
      schedule_interval_days: null,
      schedule_start_date: null,
      reminder_times: null,
    });

    const updateArg = vi.mocked(measurementRepository.updateCustomCategory).mock
      .calls[0][3];
    expect(updateArg).toEqual({
      routine_group: null,
      schedule_type: null,
      schedule_interval_days: null,
      schedule_start_date: null,
      reminder_times: null,
    });
    expect('notes' in updateArg).toBe(false);
    expect('is_routine' in updateArg).toBe(false);
    expect('schedule_days_of_week' in updateArg).toBe(false);
  });

  it('refuses turning a numeric category into a routine on update', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      { id: 'cat-1', name: 'weight_check', data_type: 'numeric' },
    ] as never);

    await expect(
      measurementService.updateCustomCategory(USER_ID, 'cat-1', {
        is_routine: true,
      })
    ).rejects.toThrow('Only yes/no categories can be routines');
    expect(measurementRepository.updateCustomCategory).not.toHaveBeenCalled();
  });

  it('refuses changing an existing routine to a non-boolean data_type when is_routine is omitted', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      {
        id: 'cat-1',
        name: 'brush_teeth',
        data_type: 'boolean',
        is_routine: true,
      },
    ] as never);

    await expect(
      measurementService.updateCustomCategory(USER_ID, 'cat-1', {
        data_type: 'numeric',
      })
    ).rejects.toThrow('Only yes/no categories can be routines');
    expect(measurementRepository.updateCustomCategory).not.toHaveBeenCalled();
  });

  it('refuses turning a cycle category into a routine on update', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      { id: 'cat-1', name: 'menstruation_flow', data_type: 'boolean' },
    ] as never);

    await expect(
      measurementService.updateCustomCategory(USER_ID, 'cat-1', {
        is_routine: true,
      })
    ).rejects.toThrow(/reproductive custom category cannot be a routine/);
    expect(measurementRepository.updateCustomCategory).not.toHaveBeenCalled();
  });
});

describe('measurementService routine updates against the saved schedule', () => {
  beforeEach(() => {
    // Set up here too, so this group runs on its own under a name filter.
    vi.clearAllMocks();
    vi.mocked(measurementRepository.getCustomCategoryOwnerId).mockResolvedValue(
      USER_ID
    );
    vi.mocked(measurementRepository.updateCustomCategory).mockResolvedValue({
      id: 'cat-1',
    } as never);
  });

  it('keeps the saved interval when only the schedule type is sent', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      {
        id: 'cat-1',
        name: 'face_mask',
        data_type: 'boolean',
        is_routine: true,
        schedule_type: 'every_n_days',
        schedule_interval_days: 3,
      },
    ] as never);

    await measurementService.updateCustomCategory(USER_ID, 'cat-1', {
      schedule_type: 'every_n_days',
    });
    expect(measurementRepository.updateCustomCategory).toHaveBeenCalled();
  });

  it('refuses clearing the weekdays of a specific-days routine', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      {
        id: 'cat-1',
        name: 'shave',
        data_type: 'boolean',
        is_routine: true,
        schedule_type: 'specific_days',
        schedule_days_of_week: [1, 3, 5],
      },
    ] as never);

    await expect(
      measurementService.updateCustomCategory(USER_ID, 'cat-1', {
        schedule_days_of_week: null,
      })
    ).rejects.toThrow('weekdays are required for a specific-days schedule');
    expect(measurementRepository.updateCustomCategory).not.toHaveBeenCalled();
  });

  it('refuses renaming a routine to a reserved reproductive name', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      { id: 'cat-1', name: 'brush_teeth', data_type: 'boolean' },
    ] as never);

    await expect(
      measurementService.updateCustomCategory(USER_ID, 'cat-1', {
        name: 'menstruation_flow',
        is_routine: true,
      })
    ).rejects.toThrow(/reproductive custom category cannot be a routine/);
    expect(measurementRepository.updateCustomCategory).not.toHaveBeenCalled();
  });
});

describe('measurementService routines day and log', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects a malformed day on the day read', async () => {
    await expect(
      measurementService.getRoutinesForDay(USER_ID, USER_ID, '2026-02-30')
    ).rejects.toThrow(ValidationError);
    expect(habitRepository.getRoutinesForDay).not.toHaveBeenCalled();
  });

  it('returns the day and routines from the repository', async () => {
    const routines = [{ id: ROUTINE_ID, due: true, done: true, streak: 1 }];
    vi.mocked(habitRepository.getRoutinesForDay).mockResolvedValue(
      routines as never
    );

    await expect(
      measurementService.getRoutinesForDay(USER_ID, USER_ID, '2026-06-26')
    ).resolves.toEqual({ date: '2026-06-26', routines });
    expect(habitRepository.getRoutinesForDay).toHaveBeenCalledWith(
      USER_ID,
      '2026-06-26'
    );
  });

  it('ticks only a routine category, maps done to true/false strings and returns the updated routine', async () => {
    vi.mocked(habitRepository.listHabits).mockResolvedValue([
      { id: ROUTINE_ID, name: 'brush_teeth', is_routine: true },
      { id: 'habit-2', name: 'meditate', is_routine: false },
    ] as never);
    vi.mocked(habitRepository.upsertHabitLog).mockResolvedValue(undefined);
    const routine = {
      id: ROUTINE_ID,
      name: 'brush_teeth',
      due: true,
      done: true,
      streak: 3,
    };
    vi.mocked(habitRepository.getRoutineForDay)
      .mockResolvedValueOnce(routine as never)
      .mockResolvedValueOnce({ ...routine, done: null, streak: 2 } as never);

    await expect(
      measurementService.logRoutine(USER_ID, ROUTINE_ID, '2026-06-26', true)
    ).resolves.toEqual({
      id: ROUTINE_ID,
      date: '2026-06-26',
      done: true,
      routine,
    });
    expect(habitRepository.upsertHabitLog).toHaveBeenLastCalledWith(
      USER_ID,
      ROUTINE_ID,
      '2026-06-26',
      'true',
      { requireRoutine: true }
    );
    expect(habitRepository.getRoutineForDay).toHaveBeenLastCalledWith(
      USER_ID,
      ROUTINE_ID,
      '2026-06-26'
    );

    await expect(
      measurementService.logRoutine(USER_ID, ROUTINE_ID, '2026-06-26', false)
    ).resolves.toEqual({
      id: ROUTINE_ID,
      date: '2026-06-26',
      done: false,
      routine: { ...routine, done: null, streak: 2 },
    });
    expect(habitRepository.upsertHabitLog).toHaveBeenLastCalledWith(
      USER_ID,
      ROUTINE_ID,
      '2026-06-26',
      'false',
      { requireRoutine: true }
    );
  });

  it('refuses to tick a habit that is not a routine', async () => {
    vi.mocked(habitRepository.listHabits).mockResolvedValue([
      { id: 'habit-2', name: 'meditate', is_routine: false },
    ] as never);

    await expect(
      measurementService.logRoutine(USER_ID, 'habit-2', '2026-06-26', true)
    ).rejects.toThrow('Routine not found.');
    expect(habitRepository.upsertHabitLog).not.toHaveBeenCalled();
  });

  it('rejects a malformed day on the log route', async () => {
    await expect(
      measurementService.logRoutine(USER_ID, ROUTINE_ID, 'not-a-day', true)
    ).rejects.toThrow(ValidationError);
    expect(habitRepository.upsertHabitLog).not.toHaveBeenCalled();
  });
});
