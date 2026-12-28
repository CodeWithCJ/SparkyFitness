import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createMockDbClient,
  type MockDbClient,
} from './helpers/mockDbClient.js';
import medicationEntryRepository from '../models/medicationEntryRepository.js';
import { v4 as uuidv4 } from 'uuid';
import { getClient } from '../db/poolManager.js';
import { MedicationEntryReferenceError } from '../utils/medicationEntryErrors.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  signedInUserIdOr: vi.fn((userId: string) => userId),
}));

describe('medicationEntryRepository.createEntry — nutrient snapshot', () => {
  let mockClient: MockDbClient;
  const userId = uuidv4();
  const medicationId = uuidv4();
  const entryId = uuidv4();

  beforeEach(() => {
    mockClient = createMockDbClient();
    mockClient.query.mockReset();
    vi.mocked(getClient).mockResolvedValue(mockClient);
    mockClient.query.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('snapshots the medication nutrients for a supplement entry', async () => {
    const nutrients = { calcium: 500, custom_nutrients: { boron: 3 } };
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            name: 'Cal-Mag',
            display_name: 'Cal-Mag',
            dose_amount: 1,
            dose_unit: 'tablet',
            is_supplement: true,
            nutrients,
            strength_value: 500,
            strength_unit: 'mg',
          },
        ],
      }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // nearby synced-dose lookup
      .mockResolvedValueOnce({
        rows: [{ id: entryId, nutrients_snapshot: nutrients }],
      }); // INSERT

    const result = await medicationEntryRepository.createEntry(userId, {
      medication_id: medicationId,
      status: 'taken',
    });

    // The med lookup must fetch is_supplement + nutrients.
    expect(mockClient.query).toHaveBeenCalledWith(
      expect.stringContaining('m.is_supplement, m.nutrients'),
      [medicationId, userId, null]
    );
    // The INSERT must persist the snapshot as a JSON string, then the strength.
    const insertCall = mockClient.query.mock.calls.find((c: unknown[]) =>
      String(c[0]).includes('INSERT INTO medication_entries')
    );
    expect(insertCall).toBeDefined();
    expect(insertCall![0]).toContain('nutrients_snapshot');
    const insertParams = insertCall![1] as unknown[];
    expect(insertParams.slice(-3)).toEqual([
      JSON.stringify(nutrients),
      500,
      'mg',
    ]);
    expect(result.id).toBe(entryId);
  });

  it('leaves nutrients_snapshot NULL for a non-supplement entry', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            name: 'Ozempic',
            display_name: 'Ozempic',
            dose_amount: 0.5,
            dose_unit: 'mg',
            is_supplement: false,
            nutrients: {},
          },
        ],
      }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // nearby synced-dose lookup
      .mockResolvedValueOnce({ rows: [{ id: entryId }] }); // INSERT

    await medicationEntryRepository.createEntry(userId, {
      medication_id: medicationId,
      status: 'taken',
    });

    const insertCall = mockClient.query.mock.calls.find((c: unknown[]) =>
      String(c[0]).includes('INSERT INTO medication_entries')
    );
    const insertParams = insertCall![1] as unknown[];
    // Nutrients, then a strength the medication does not have.
    expect(insertParams.slice(-3)).toEqual([null, null, null]);
  });

  it('forces a supplement dose_amount_snapshot from the medication, ignoring a client-supplied value', async () => {
    const nutrients = { calcium: 500 };
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            name: 'Cal-Mag',
            display_name: 'Cal-Mag',
            dose_amount: 2, // authoritative COALESCE(ms.dose_amount, m.dose_amount)
            dose_unit: 'dose',
            is_supplement: true,
            nutrients,
          },
        ],
      }) // medication lookup
      .mockResolvedValueOnce({ rows: [] }) // nearby synced-dose lookup
      .mockResolvedValueOnce({
        rows: [{ id: entryId, nutrients_snapshot: nutrients }],
      }); // INSERT

    await medicationEntryRepository.createEntry(userId, {
      medication_id: medicationId,
      status: 'taken',
      dose_amount_snapshot: 99, // hostile/stale client value — must be ignored for supplements
    });

    const insertCall = mockClient.query.mock.calls.find((c: unknown[]) =>
      String(c[0]).includes('INSERT INTO medication_entries')
    );
    const insertParams = insertCall![1] as unknown[];
    // dose_amount_snapshot is the 9th INSERT column (index 8).
    expect(insertParams[8]).toBe(2);
  });
});

describe('medicationEntryRepository — references must belong to the caller', () => {
  let mockClient: MockDbClient;
  const userId = uuidv4();
  const medicationId = uuidv4();
  const scheduleId = uuidv4();
  const entryId = uuidv4();

  beforeEach(() => {
    mockClient = createMockDbClient();
    mockClient.query.mockReset();
    vi.mocked(getClient).mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const insertCalled = () =>
    mockClient.query.mock.calls.some((c: unknown[]) =>
      String(c[0]).includes('INSERT INTO medication_entries')
    );

  it("refuses an entry for a medication that is not the caller's, writing nothing", async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }); // medication lookup finds no row

    await expect(
      medicationEntryRepository.createEntry(userId, {
        medication_id: medicationId,
        status: 'taken',
      })
    ).rejects.toMatchObject({
      name: 'MedicationEntryReferenceError',
      reason: 'medication_not_found',
    });
    expect(insertCalled()).toBe(false);
    expect(mockClient.release).toHaveBeenCalled();
  });

  it("refuses a schedule that is not one of the medication's", async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            name: 'Ozempic',
            display_name: 'Ozempic',
            dose_amount: 0.5,
            dose_unit: 'mg',
            is_supplement: false,
            nutrients: {},
            schedule_found: null,
          },
        ],
      });

    await expect(
      medicationEntryRepository.createEntry(userId, {
        medication_id: medicationId,
        schedule_id: scheduleId,
        status: 'taken',
      })
    ).rejects.toBeInstanceOf(MedicationEntryReferenceError);
    expect(insertCalled()).toBe(false);
  });

  it('still logs an entry for the right medication and schedule', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({
        rows: [
          {
            name: 'Ozempic',
            display_name: 'Ozempic',
            dose_amount: 0.5,
            dose_unit: 'mg',
            is_supplement: false,
            nutrients: {},
            schedule_found: scheduleId,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // no governing terminal decision
      .mockResolvedValueOnce({ rows: [] }) // nearby synced-dose lookup
      .mockResolvedValueOnce({ rows: [] }) // bare-slot replay: no stored row yet
      .mockResolvedValueOnce({ rows: [{ id: entryId }] }); // INSERT

    const result = await medicationEntryRepository.createEntry(userId, {
      medication_id: medicationId,
      schedule_id: scheduleId,
      status: 'taken',
    });
    expect(result.id).toBe(entryId);
    expect(insertCalled()).toBe(true);
  });

  it('keeps the consumed sample id when custom fields are replaced', async () => {
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: entryId }] }); // UPDATE

    await medicationEntryRepository.updateEntry(userId, entryId, {
      taken_at: '2026-12-13T09:00:00.000Z',
      custom_fields: {},
    });

    const update = mockClient.query.mock.calls.find((c: unknown[]) =>
      String(c[0]).includes('UPDATE medication_entries')
    );
    expect(update).toBeDefined();
    expect(update![0]).toContain("custom_fields->>'consumed_source_id'");
    expect(update![0]).toContain(
      "jsonb_build_object('consumed_source_id', custom_fields->>'consumed_source_id')"
    );
  });

  it.each([
    ['custom fields', { custom_fields: {} }],
    ['the time', { taken_at: '2026-12-13T09:00:00.000Z' }],
    ['both', { taken_at: '2026-12-13T09:00:00.000Z', custom_fields: {} }],
  ])(
    'ends an assumed time only when the time changes (%s)',
    async (_name, data) => {
      mockClient.query.mockResolvedValueOnce({ rows: [{ id: entryId }] }); // UPDATE
      await medicationEntryRepository.updateEntry(userId, entryId, data);
      const sql = String(
        mockClient.query.mock.calls.find((c: unknown[]) =>
          String(c[0]).includes('UPDATE medication_entries')
        )![0]
      );
      // One assignment: PostgreSQL refuses a column set twice.
      expect(sql.match(/custom_fields = /g)).toHaveLength(1);
      expect(sql.includes("- 'assumed_taken_at'")).toBe('taken_at' in data);
      expect(
        sql.includes(
          "jsonb_build_object('assumed_taken_at', custom_fields->>'assumed_taken_at')"
        )
      ).toBe('custom_fields' in data);
    }
  );

  it('refuses to move an entry onto a schedule of another medication', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [{ medication_id: 'med-1' }] }) // lock-key pre-read
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // schedule not this entry's
      .mockResolvedValueOnce({ rowCount: 1, rows: [{}] }) // entry exists
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      medicationEntryRepository.updateEntry(userId, entryId, {
        schedule_id: scheduleId,
      })
    ).rejects.toMatchObject({ reason: 'schedule_mismatch' });
    expect(
      mockClient.query.mock.calls.some((c: unknown[]) =>
        String(c[0]).includes('UPDATE medication_entries')
      )
    ).toBe(false);
  });

  it('answers not-found for an unknown entry even with a schedule', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // lock-key pre-read: entry unknown
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // schedule probe
      .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // entry existence
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      medicationEntryRepository.updateEntry(userId, entryId, {
        schedule_id: scheduleId,
      })
    ).resolves.toBeNull();
  });
});
