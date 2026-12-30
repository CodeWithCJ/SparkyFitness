import { vi, beforeEach, describe, expect, it } from 'vitest';
import {
  coachHabitCategories,
  customMeasurementsResponseSchema,
} from '@workspace/shared';
import measurementService from '../services/measurementService.js';
import measurementRepository from '../models/measurementRepository.js';
import { CustomCategoryExistsError } from '../utils/errors.js';

vi.mock('../models/measurementRepository');

describe('getOrCreateCustomCategory - health display_name', () => {
  const userId = 'user-1';
  const actingUserId = 'user-1';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a new HRV_SDNN category with a friendly display_name', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([]);
    vi.mocked(measurementRepository.createCustomCategory).mockResolvedValue({
      id: 'cat-1',
      created: true,
      category: {
        id: 'cat-1',
        name: 'HRV_SDNN',
        display_name: 'HRV (SDNN)',
        frequency: 'Daily',
        measurement_type: 'N/A',
        data_type: 'numeric',
      },
    });

    const category = await measurementService.getOrCreateCustomCategory(
      userId,
      actingUserId,
      'HRV_SDNN'
    );

    expect(measurementRepository.createCustomCategory).toHaveBeenCalledTimes(1);
    const created = vi.mocked(measurementRepository.createCustomCategory).mock
      .calls[0][0];
    expect(created.name).toBe('HRV_SDNN');
    expect(created.display_name).toBe('HRV (SDNN)');
    expect(category.id).toBe('cat-1');
  });

  it('uses the stored settings when another sync created the category first', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([]);
    vi.mocked(measurementRepository.createCustomCategory).mockResolvedValue({
      id: 'cat-3',
      created: false,
      category: {
        id: 'cat-3',
        name: 'HRV_SDNN',
        display_name: 'HRV (SDNN)',
        frequency: 'Hourly',
        measurement_type: 'N/A',
        data_type: 'numeric',
      },
    });

    const category = await measurementService.getOrCreateCustomCategory(
      userId,
      actingUserId,
      'HRV_SDNN'
    );

    expect(category).toMatchObject({ id: 'cat-3', frequency: 'Hourly' });
  });

  it('backfills display_name on an existing HRV category that has none', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      { id: 'cat-2', name: 'HRV', display_name: null },
    ]);
    vi.mocked(measurementRepository.updateCustomCategory).mockResolvedValue({
      id: 'cat-2',
      name: 'HRV',
      display_name: 'HRV (RMSSD)',
    });

    const category = await measurementService.getOrCreateCustomCategory(
      userId,
      actingUserId,
      'HRV'
    );

    expect(measurementRepository.createCustomCategory).not.toHaveBeenCalled();
    expect(measurementRepository.updateCustomCategory).toHaveBeenCalledWith(
      'cat-2',
      userId,
      actingUserId,
      { display_name: 'HRV (RMSSD)' }
    );
    expect(category.display_name).toBe('HRV (RMSSD)');
  });

  it('does not overwrite an existing display_name', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      { id: 'cat-3', name: 'HRV', display_name: 'My custom label' },
    ]);

    const category = await measurementService.getOrCreateCustomCategory(
      userId,
      actingUserId,
      'HRV'
    );

    expect(measurementRepository.updateCustomCategory).not.toHaveBeenCalled();
    expect(measurementRepository.createCustomCategory).not.toHaveBeenCalled();
    expect(category.display_name).toBe('My custom label');
  });

  it('leaves categories without a known mapping untouched', async () => {
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      { id: 'cat-4', name: 'respiratory_rate', display_name: null },
    ]);

    await measurementService.getOrCreateCustomCategory(
      userId,
      actingUserId,
      'respiratory_rate'
    );

    expect(measurementRepository.updateCustomCategory).not.toHaveBeenCalled();
    expect(measurementRepository.createCustomCategory).not.toHaveBeenCalled();
  });
});

describe('createCustomCategory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the new category id', async () => {
    vi.mocked(measurementRepository.createCustomCategory).mockResolvedValue({
      id: 'cat-1',
      created: true,
      category: {
        id: 'cat-1',
        name: 'Waist',
        display_name: null,
        frequency: 'Daily',
        measurement_type: 'cm',
        data_type: 'numeric',
      },
    });

    await expect(
      measurementService.createCustomCategory('user-1', 'user-1', {
        name: 'Waist',
      })
    ).resolves.toEqual({ id: 'cat-1' });
  });

  it('rejects a name the user already has', async () => {
    vi.mocked(measurementRepository.createCustomCategory).mockResolvedValue({
      id: 'cat-1',
      created: false,
      category: {
        id: 'cat-1',
        name: 'Waist',
        display_name: null,
        frequency: 'Daily',
        measurement_type: 'cm',
        data_type: 'numeric',
      },
    });

    await expect(
      measurementService.createCustomCategory('user-1', 'user-1', {
        name: 'Waist',
      })
    ).rejects.toBeInstanceOf(CustomCategoryExistsError);
  });
});

describe('hidden custom categories', () => {
  const category = {
    id: 'cat-1',
    name: 'Waist',
    display_name: null,
    data_type: null,
    measurement_type: 'cm',
    frequency: 'Daily',
    is_archived: true,
  };
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(measurementRepository.getCustomCategoryOwnerId).mockResolvedValue(
      'owner'
    );
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue([
      category,
    ]);
    vi.mocked(measurementRepository.createCustomCategory).mockResolvedValue({
      id: category.id,
      created: false,
      category,
    });
    vi.mocked(measurementRepository.updateCustomCategory).mockResolvedValue({
      ...category,
      is_archived: false,
    });
  });

  it('defaults to preserving readings and records the delegate', async () => {
    vi.mocked(measurementRepository.archiveCustomCategory).mockResolvedValue(
      true
    );
    await expect(
      measurementService.deleteCustomCategory('owner', category.id, 'actor')
    ).resolves.toEqual({
      message:
        'Custom category hidden. Your logged measurements are preserved.',
      status: 'hidden',
    });
    expect(measurementRepository.archiveCustomCategory).toHaveBeenCalledWith(
      category.id,
      'owner',
      'actor'
    );
    expect(measurementRepository.deleteCustomCategory).not.toHaveBeenCalled();
  });

  it('only permanently deletes on explicit request', async () => {
    vi.mocked(measurementRepository.deleteCustomCategory).mockResolvedValue(
      true
    );
    await expect(
      measurementService.deleteCustomCategory(
        'owner',
        category.id,
        'owner',
        'delete_with_history'
      )
    ).resolves.toEqual({
      message: 'Custom category and its logged measurements deleted.',
      status: 'deleted_with_history',
    });
    expect(measurementRepository.deleteCustomCategory).toHaveBeenCalledWith(
      category.id,
      'owner',
      'owner'
    );
    expect(measurementRepository.archiveCustomCategory).not.toHaveBeenCalled();
  });

  it('restores in place when a compatible name is reused and resets omitted routine and display_name fields', async () => {
    const data = {
      name: 'Waist',
      measurement_type: 'cm',
      frequency: 'Hourly',
      data_type: 'numeric',
    };
    await expect(
      measurementService.createCustomCategory('owner', 'actor', data)
    ).resolves.toEqual({ id: category.id });
    expect(measurementRepository.updateCustomCategory).toHaveBeenCalledWith(
      category.id,
      'owner',
      'actor',
      {
        ...data,
        display_name: null,
        is_archived: false,
        is_routine: false,
        routine_group: null,
        notes: null,
        schedule_type: null,
        schedule_days_of_week: null,
        schedule_interval_days: null,
        schedule_start_date: null,
        reminder_times: null,
      },
      { requireArchived: true }
    );
  });

  it('throws CustomCategoryExistsError if a concurrent request already restored the hidden category', async () => {
    vi.mocked(measurementRepository.updateCustomCategory).mockResolvedValue(
      undefined
    );
    await expect(
      measurementService.createCustomCategory('owner', 'actor', {
        name: 'Waist',
        measurement_type: 'cm',
        frequency: 'Daily',
        data_type: 'numeric',
      })
    ).rejects.toBeInstanceOf(CustomCategoryExistsError);
  });

  it('retries creation if a concurrent permanent delete removes the hidden category before restore', async () => {
    vi.mocked(measurementRepository.createCustomCategory)
      .mockResolvedValueOnce({
        id: category.id,
        created: false,
        category,
      })
      .mockResolvedValueOnce({
        id: 'new-cat-id',
        created: true,
        category: { ...category, id: 'new-cat-id', is_archived: false },
      });
    vi.mocked(measurementRepository.getCustomCategoryOwnerId)
      .mockResolvedValueOnce('owner')
      .mockResolvedValueOnce(undefined);
    vi.mocked(measurementRepository.updateCustomCategory).mockResolvedValue(
      undefined
    );

    await expect(
      measurementService.createCustomCategory('owner', 'actor', {
        name: 'Waist',
        measurement_type: 'cm',
        frequency: 'Daily',
        data_type: 'numeric',
      })
    ).resolves.toEqual({ id: 'new-cat-id' });
  });

  it.each([
    ['text', 'cm'],
    ['numeric', 'in'],
  ])(
    'rejects incompatible %s / %s without changing history',
    async (data_type, measurement_type) => {
      await expect(
        measurementService.createCustomCategory('owner', 'owner', {
          name: 'Waist',
          data_type,
          measurement_type,
        })
      ).rejects.toMatchObject({
        name: 'CustomCategoryExistsError',
        message: expect.stringMatching(
          /hidden category.*Restore.*permanently delete/i
        ),
      });
      expect(measurementRepository.updateCustomCategory).not.toHaveBeenCalled();
    }
  );

  it('accepts legacy embedded metadata and omits archived coach habits', () => {
    expect(
      customMeasurementsResponseSchema.shape.custom_categories.safeParse({
        name: 'Waist',
        display_name: null,
        measurement_type: 'cm',
        frequency: 'Daily',
        data_type: null,
      }).success
    ).toBe(true);
    const active = { name: 'Read', data_type: 'boolean' };
    expect(
      coachHabitCategories([
        active,
        { name: 'Walk', data_type: 'boolean', is_archived: true },
      ])
    ).toEqual([active]);
  });
});
