import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../models/measurementRepository.js', () => ({
  default: {
    getCustomCategories: vi.fn(),
    getCustomMeasurementEntries: vi.fn(),
    getCustomMeasurementEntriesByDate: vi.fn(),
    getLatestManualCustomEntriesOnOrBeforeDate: vi.fn(),
    getCustomMeasurementsByDateRange: vi.fn(),
    upsertCustomMeasurement: vi.fn(),
    createCustomCategory: vi.fn(),
    getCustomCategoryOwnerId: vi.fn(),
    updateCustomCategory: vi.fn(),
    deleteCustomCategory: vi.fn(),
    getCustomMeasurementOwnerId: vi.fn(),
    getCustomMeasurementCategoryName: vi.fn(),
    deleteCustomMeasurement: vi.fn(),
  },
  WATER_ENTRY_CLIENT_ID_INDEX: 'idx_water_intake_entries_client_id',
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));

import measurementRepository from '../models/measurementRepository.js';
import measurementService from '../services/measurementService.js';
import { createCategoryResolver } from '../services/healthDataHandlers.js';
import { dbContextStorage } from '../db/poolManager.js';

const OWNER_ID = 'owner-111';
const DELEGATE_ID = 'delegate-222';

const CATEGORIES = [
  { id: 'cat-glp1', name: 'glp1_dose', frequency: 'Daily' },
  { id: 'cat-flow', name: 'menstruation_flow', frequency: 'Daily' },
  { id: 'cat-mucus', name: 'cervical_mucus', frequency: 'Daily' },
];

describe('measurementService custom category isolation for delegates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(measurementRepository.getCustomCategories).mockResolvedValue(
      CATEGORIES as never
    );
  });

  it('hides reproductive custom categories from delegates while keeping them for the owner', async () => {
    const ownerCats = await measurementService.getCustomCategories(
      OWNER_ID,
      OWNER_ID
    );
    expect(ownerCats.map((c: { name: string }) => c.name)).toEqual([
      'glp1_dose',
      'menstruation_flow',
      'cervical_mucus',
    ]);

    const delegateCats = await measurementService.getCustomCategories(
      DELEGATE_ID,
      OWNER_ID
    );
    expect(delegateCats.map((c: { name: string }) => c.name)).toEqual([
      'glp1_dose',
    ]);
  });

  it('filters reproductive custom entries from list, date, and latest-manual reads for delegates', async () => {
    const sampleEntries = [
      {
        id: 'e1',
        category_id: 'cat-glp1',
        custom_categories: { name: 'glp1_dose' },
      },
      {
        id: 'e2',
        category_id: 'cat-flow',
        custom_categories: { name: 'menstruation_flow' },
      },
    ];
    vi.mocked(
      measurementRepository.getCustomMeasurementEntries
    ).mockResolvedValue(sampleEntries as never);
    vi.mocked(
      measurementRepository.getCustomMeasurementEntriesByDate
    ).mockResolvedValue(sampleEntries as never);
    vi.mocked(
      measurementRepository.getLatestManualCustomEntriesOnOrBeforeDate
    ).mockResolvedValue([
      { id: 'e1', category_id: 'cat-glp1', value: '2.5' },
      { id: 'e2', category_id: 'cat-flow', value: 'light' },
    ] as never);

    const listRes = await measurementService.getCustomMeasurementEntries(
      OWNER_ID,
      10,
      'entry_date.desc',
      {},
      DELEGATE_ID
    );
    expect(listRes.map((e: { id: string }) => e.id)).toEqual(['e1']);

    const byDateRes =
      await measurementService.getCustomMeasurementEntriesByDate(
        DELEGATE_ID,
        OWNER_ID,
        '2026-12-01'
      );
    expect(byDateRes.map((e: { id: string }) => e.id)).toEqual(['e1']);

    const latestRes =
      await measurementService.getLatestManualCustomEntriesOnOrBeforeDate(
        DELEGATE_ID,
        OWNER_ID,
        '2026-12-01'
      );
    expect(latestRes.map((e: { id: string }) => e.id)).toEqual(['e1']);
  });

  it('returns empty array for range reads on reproductive categories by delegates', async () => {
    const res = await measurementService.getCustomMeasurementsByDateRange(
      DELEGATE_ID,
      OWNER_ID,
      'cat-flow',
      '2026-11-01',
      '2026-12-01'
    );
    expect(res).toEqual([]);
    expect(
      measurementRepository.getCustomMeasurementsByDateRange
    ).not.toHaveBeenCalled();
  });

  it('blocks delegates from creating or logging reproductive custom categories', async () => {
    await expect(
      measurementService.createCustomCategory(OWNER_ID, DELEGATE_ID, {
        name: 'menstruation_flow',
      })
    ).rejects.toThrow(/Forbidden/);

    await expect(
      measurementService.upsertCustomMeasurementEntry(OWNER_ID, DELEGATE_ID, {
        category_id: 'cat-flow',
        value: 'light',
        entry_date: '2026-12-01',
      } as never)
    ).rejects.toThrow(/Forbidden/);
  });

  it('prevents renaming built-in reproductive categories while allowing display_name updates', async () => {
    vi.mocked(measurementRepository.getCustomCategoryOwnerId).mockResolvedValue(
      OWNER_ID as never
    );
    vi.mocked(measurementRepository.updateCustomCategory).mockResolvedValue({
      id: 'cat-flow',
      name: 'menstruation_flow',
      display_name: 'Cycle Flow',
    } as never);

    await expect(
      measurementService.updateCustomCategory(OWNER_ID, 'cat-flow', {
        name: 'Flow',
      })
    ).rejects.toThrow(/Forbidden/);
    expect(measurementRepository.updateCustomCategory).not.toHaveBeenCalled();

    const updated = await measurementService.updateCustomCategory(
      OWNER_ID,
      'cat-flow',
      { display_name: 'Cycle Flow' }
    );
    expect(updated).toEqual({
      id: 'cat-flow',
      name: 'menstruation_flow',
      display_name: 'Cycle Flow',
    });

    await expect(
      measurementService.updateCustomCategory(
        OWNER_ID,
        'cat-glp1',
        { name: 'menstruation_flow' },
        DELEGATE_ID
      )
    ).rejects.toThrow(/Forbidden/);
  });

  it('fails closed for unresolved category IDs when a delegate reads latest manual entries', async () => {
    vi.mocked(
      measurementRepository.getLatestManualCustomEntriesOnOrBeforeDate
    ).mockResolvedValue([
      { id: 'e1', category_id: 'cat-glp1', value: '2.5' },
      { id: 'e-orphan', category_id: 'cat-deleted', value: 'heavy' },
    ] as never);

    const latestRes =
      await measurementService.getLatestManualCustomEntriesOnOrBeforeDate(
        DELEGATE_ID,
        OWNER_ID,
        '2026-12-01'
      );
    expect(latestRes.map((e: { id: string }) => e.id)).toEqual(['e1']);
  });

  it('blocks delegates from resolving reproductive categories in health-data ingestion', async () => {
    const resolveCategory = createCategoryResolver();
    await expect(
      resolveCategory(OWNER_ID, DELEGATE_ID, 'menstruation_flow')
    ).rejects.toThrow(/Forbidden/);

    await expect(
      dbContextStorage.run({ authenticatedUserId: DELEGATE_ID }, () =>
        resolveCategory(OWNER_ID, OWNER_ID, 'menstruation_flow')
      )
    ).rejects.toThrow(/Forbidden/);

    const ownerCat = await resolveCategory(
      OWNER_ID,
      OWNER_ID,
      'menstruation_flow'
    );
    expect(ownerCat).toEqual(CATEGORIES[1]);
  });

  it('blocks delegates from deleting reproductive categories and their entries', async () => {
    vi.mocked(measurementRepository.getCustomCategoryOwnerId).mockResolvedValue(
      OWNER_ID as never
    );
    vi.mocked(
      measurementRepository.getCustomMeasurementOwnerId
    ).mockResolvedValue(OWNER_ID as never);
    vi.mocked(
      measurementRepository.getCustomMeasurementCategoryName
    ).mockResolvedValue('menstruation_flow');

    await expect(
      measurementService.deleteCustomCategory(OWNER_ID, 'cat-flow', DELEGATE_ID)
    ).rejects.toThrow(/Forbidden/);
    expect(measurementRepository.deleteCustomCategory).not.toHaveBeenCalled();

    await expect(
      measurementService.deleteCustomMeasurementEntry(
        OWNER_ID,
        'entry-flow-1',
        DELEGATE_ID
      )
    ).rejects.toThrow(/Forbidden/);
    expect(
      measurementRepository.deleteCustomMeasurement
    ).not.toHaveBeenCalled();
  });
});
