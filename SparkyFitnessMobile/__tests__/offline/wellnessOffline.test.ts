import { __setOfflineDbForTests } from '../../src/offline/db';
import { putCacheRows } from '../../src/offline/cacheStore';
import { listUnconfirmedOutbox } from '../../src/offline/outbox';
import {
  __clearOutboxHandlersForTests,
  getOutboxHandler,
} from '../../src/offline/handlers/registry';
import { registerWellnessHandlers } from '../../src/offline/handlers/wellness';
import {
  IDENTITY_COLLECTION,
  IDENTITY_KEY,
} from '../../src/offline/syncEngine';
import {
  clearDailyCustomMeasurement,
  saveCheckIn,
  saveDailyCustomMeasurement,
  saveScore,
} from '../../src/offline/wellnessWrites';
import { logSymptom } from '../../src/offline/symptomOffline';
import {
  logSymptomEntry,
  saveSymptomDefinition,
} from '../../src/services/api/symptomsApi';
import {
  createJournalNote,
  readJournalEntries,
  removeJournalNote,
  updateJournalNote,
} from '../../src/offline/journalOffline';
import {
  createJournalEntry,
  fetchJournalEntries,
  updateJournalEntry,
} from '../../src/services/api/journalApi';
import {
  changeEntry,
  logEntry,
  removeEntry,
} from '../../src/offline/medicationOffline';
import {
  doseEntityId,
  MEDICATION_DOSE_SET,
  MEDICATION_PRN_LOG,
  queueWellness,
  type DosePayload,
} from '../../src/offline/wellnessQueue';
import type { MedicationEntry } from '@workspace/shared';
import {
  createCustomCategory,
  fetchMeasurements,
  saveCustomMeasurement,
  upsertCheckIn,
} from '../../src/services/api/measurementsApi';
import {
  createEntry,
  deleteEntry,
  listEntries,
  listMedications,
  updateEntry,
} from '../../src/services/api/medicationsApi';
import { ApiError } from '../../src/services/api/errors';
import {
  accountGeneration,
  bumpAccountGeneration,
} from '../../src/offline/accountGeneration';
import {
  setServerKnownUnreachable,
  subscribeOfflineFallbackUsed,
} from '../../src/offline/connection';
import { CACHE_COLLECTIONS } from '../../src/offline/collections';
import {
  readCheckInDay,
  WELLNESS_PACK_KEY,
} from '../../src/offline/wellnessReads';
import { createOrQueue } from '../../src/offline/wellnessEntries';
import { createTestDb } from '../helpers/offlineTestDb';
import type { OfflineDb, OutboxRow } from '../../src/offline/types';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfigId: jest.fn(async () => 's1'),
  getActiveServerConfig: jest.fn(async () => ({ id: 's1' })),
}));
jest.mock('../../src/services/api/journalApi');
jest.mock('../../src/services/api/measurementsApi');
jest.mock('../../src/services/api/medicationsApi');
jest.mock('../../src/services/api/symptomsApi');
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

const DAY = '2026-12-22';
const offline = () => new TypeError('Network request failed');
const mock = (fn: unknown) => fn as jest.Mock;

let db: OfflineDb;

beforeEach(async () => {
  jest.resetAllMocks();
  setServerKnownUnreachable(false);
  const storage = jest.requireMock('../../src/services/storage');
  mock(storage.getActiveServerConfigId).mockResolvedValue('s1');
  mock(storage.getActiveServerConfig).mockResolvedValue({ id: 's1' });
  db = await createTestDb();
  __setOfflineDbForTests(db);
  __clearOutboxHandlersForTests();
  registerWellnessHandlers();
  await putCacheRows(db, 's1', IDENTITY_COLLECTION, [
    { key: IDENTITY_KEY, payload: { id: 'u1' } },
  ]);
});

const rows = () => listUnconfirmedOutbox(db, 's1');
const send = (row: OutboxRow) =>
  getOutboxHandler(row.kind)!.send(row, { serverConfig: undefined });

const dose = {
  medication_id: 'm1',
  schedule_id: 's1',
  entry_date: DAY,
  taken_at: `${DAY}T08:00:00.000Z`,
};

it('keeps both fields of two offline measurement saves', async () => {
  mock(upsertCheckIn).mockRejectedValue(offline());
  await saveCheckIn({ entryDate: DAY, weight: 70 });
  await saveCheckIn({ entryDate: DAY, waist: 80 });

  const [row, ...others] = await rows();
  expect(others).toHaveLength(0);
  expect(row.payload).toEqual({
    entryDate: DAY,
    fields: { weight: 70, waist: 80 },
  });
});

it('does not queue a save the server refused', async () => {
  mock(upsertCheckIn).mockRejectedValue(new ApiError('bad', 400, 'bad'));
  await expect(saveCheckIn({ entryDate: DAY, weight: 70 })).rejects.toThrow();
  expect(await rows()).toHaveLength(0);
});

describe('a scheduled dose logged offline', () => {
  const queueTaken = async () => {
    mock(createEntry).mockRejectedValueOnce(offline());
    const entry = await logEntry({ ...dose, status: 'taken' });
    const [row] = await rows();
    return { entry, row };
  };
  const serverEntry = (patch: object) => ({
    id: 'e9',
    medication_id: 'm1',
    schedule_id: 's1',
    entry_date: DAY,
    status: 'taken',
    taken_at: dose.taken_at,
    ...patch,
  });

  beforeEach(() => mock(listMedications).mockResolvedValue([]));

  it('is created when the slot is empty', async () => {
    const { row } = await queueTaken();
    mock(listEntries).mockResolvedValue([]);
    mock(createEntry).mockResolvedValue({ id: 'e1' });
    expect(await send(row)).toEqual({ outcome: 'synced' });
    expect(mock(createEntry).mock.calls[1][0]).toMatchObject({
      status: 'taken',
      client_id: (row.payload as DosePayload).clientId,
    });
  });

  it('writes nothing when it was logged elsewhere the same way', async () => {
    const { row } = await queueTaken();
    mock(listEntries).mockResolvedValue([serverEntry({})]);
    expect(await send(row)).toEqual({ outcome: 'synced' });
    expect(createEntry).toHaveBeenCalledTimes(1);
    expect(updateEntry).not.toHaveBeenCalled();
  });

  it('asks when it was logged elsewhere differently', async () => {
    const { row } = await queueTaken();
    mock(listEntries).mockResolvedValue([serverEntry({ status: 'skipped' })]);
    expect(await send(row)).toEqual({ outcome: 'conflict' });
    expect(updateEntry).not.toHaveBeenCalled();
  });

  it('overwrites once the person chose this phone', async () => {
    const { row } = await queueTaken();
    mock(listEntries).mockResolvedValue([serverEntry({ status: 'skipped' })]);
    await send({
      ...row,
      payload: { ...(row.payload as DosePayload), force: true },
    });
    expect(updateEntry).toHaveBeenCalledWith(
      'e9',
      expect.objectContaining({ status: 'taken' }),
      undefined
    );
  });

  it('keeps the unlog when the send may have reached the server', async () => {
    const { entry } = await queueTaken();
    await removeEntry(entry);
    const [row] = await rows();
    expect(row.payload).toMatchObject({ status: null, submitted: true });
  });

  it('removes its own entry when the reply was lost, then unlogged', async () => {
    const { entry, row } = await queueTaken();
    await db.run(`UPDATE outbox SET attempts = 1 WHERE id = ?`, [row.id]);
    await removeEntry(entry);
    const [waiting] = await rows();
    expect(waiting.kind).toBe(MEDICATION_DOSE_SET);
    mock(listEntries).mockResolvedValue([
      serverEntry({ client_id: (waiting.payload as DosePayload).clientId }),
    ]);
    await send(waiting);
    expect(deleteEntry).toHaveBeenCalledWith('e9', undefined);
  });
});

describe('a dose tap carrying write preconditions offline', () => {
  const shownEntry: MedicationEntry = {
    id: 'e9',
    medication_id: 'm1',
    schedule_id: 's1',
    user_id: 'u1',
    status: 'snoozed',
    taken_at: null,
    scheduled_for: null,
    entry_date: DAY,
    med_name_snapshot: 'Lisinopril',
    dose_amount_snapshot: null,
    dose_unit_snapshot: null,
    notes: null,
    source: 'manual',
    custom_fields: {},
    created_at: `${DAY}T07:00:00.000Z`,
    updated_at: `${DAY}T07:00:00.000Z`,
  };

  it('stays a slot dose when it carries the observed row as preconditions', async () => {
    mock(updateEntry).mockRejectedValue(offline());
    await changeEntry(
      'e9',
      {
        schedule_id: 's1',
        status: 'taken',
        taken_at: `${DAY}T08:05:00.000Z`,
        expected_status: 'snoozed',
        expected_entry_date: DAY,
        expected_schedule_id: 's1',
      },
      shownEntry
    );

    const [row] = await rows();
    expect(row.kind).toBe(MEDICATION_DOSE_SET);
    // The queued payload carries the slot fields, never the preconditions:
    // the replay re-checks the stored row itself instead of uploading a
    // stale guard that can fail with a 409.
    expect(JSON.stringify(row.payload)).not.toContain('expected_');
  });

  it('keeps a plain tap on the slot path', async () => {
    mock(updateEntry).mockRejectedValue(offline());
    await changeEntry(
      'e9',
      {
        schedule_id: 's1',
        status: 'taken',
        taken_at: `${DAY}T08:05:00.000Z`,
      },
      shownEntry
    );
    const [row] = await rows();
    expect(row.kind).toBe(MEDICATION_DOSE_SET);
  });

  it('still routes a real edit to the as-needed queue', async () => {
    mock(updateEntry).mockRejectedValue(offline());
    await changeEntry('e9', { notes: 'take with food' }, shownEntry);
    const [row] = await rows();
    expect(row.kind).toBe(MEDICATION_PRN_LOG);
  });

  const serverRow = (patch: object = {}) => ({
    ...shownEntry,
    ...patch,
  });

  const guardedTap = () =>
    changeEntry(
      'e9',
      {
        schedule_id: 's1',
        status: 'taken',
        taken_at: `${DAY}T08:05:00.000Z`,
        expected_status: 'snoozed',
        expected_entry_date: DAY,
        expected_schedule_id: 's1',
      },
      shownEntry
    );

  it('replays as a conflict when a newer decision intervened', async () => {
    mock(updateEntry).mockRejectedValue(offline());
    await guardedTap();
    const [row] = await rows();
    mock(updateEntry).mockClear();

    // Another device skipped the dose while the tap waited: the newer
    // decision stands and the replay must not overwrite it.
    mock(listMedications).mockResolvedValue([]);
    mock(listEntries).mockResolvedValue([serverRow({ status: 'skipped' })]);
    expect(await send(row)).toEqual({ outcome: 'conflict' });
    expect(updateEntry).not.toHaveBeenCalled();
  });

  it('transitions an unchanged observed row carrying commit-time preconditions', async () => {
    mock(updateEntry).mockRejectedValue(offline());
    await guardedTap();
    const [row] = await rows();
    mock(updateEntry).mockClear();

    // The row is still as the tap saw it: the transition proceeds, and
    // the replayed update carries the preconditions the online tap would
    // have sent, so the server rechecks the observed state at commit time.
    mock(listMedications).mockResolvedValue([]);
    mock(listEntries).mockResolvedValue([serverRow({})]);
    mock(updateEntry).mockResolvedValue(serverRow({ status: 'taken' }));
    expect(await send(row)).toEqual({ outcome: 'synced' });
    expect(updateEntry).toHaveBeenCalledWith(
      'e9',
      expect.objectContaining({
        status: 'taken',
        expected_status: 'snoozed',
        expected_entry_date: DAY,
        expected_schedule_id: 's1',
      }),
      undefined
    );
  });

  it('syncs a replay whose write already committed', async () => {
    mock(updateEntry).mockRejectedValue(offline());
    await guardedTap();
    const [row] = await rows();
    mock(updateEntry).mockClear();

    // The PUT committed but its answer was lost, so the tap was queued:
    // the server already holds the requested state - a no-op success,
    // not a conflict for the person to resolve.
    mock(listMedications).mockResolvedValue([]);
    mock(listEntries).mockResolvedValue([serverRow({ status: 'taken' })]);
    expect(await send(row)).toEqual({ outcome: 'synced' });
    expect(updateEntry).not.toHaveBeenCalled();
  });

  it('conflicts a tap that observed the row but not its status', async () => {
    // A row queued by an older build: it names the entry it saw without
    // the status it saw. With nothing to compare, the replay conflicts
    // for the person to decide instead of overwriting.
    await queueWellness(
      MEDICATION_DOSE_SET,
      doseEntityId('m1', 's1', DAY),
      DAY,
      {
        medicationId: 'm1',
        scheduleId: 's1',
        entryDate: DAY,
        status: 'taken',
        takenAt: null,
        clientId: 'legacy-1',
        seenEntryId: 'e9',
      }
    );
    const [row] = await rows();
    mock(listMedications).mockResolvedValue([]);
    mock(listEntries).mockResolvedValue([serverRow({ status: 'snoozed' })]);
    expect(await send(row)).toEqual({ outcome: 'conflict' });
    expect(updateEntry).not.toHaveBeenCalled();
  });

  it('conflicts when the observed slotless row was claimed before replay', async () => {
    mock(updateEntry).mockRejectedValue(offline());
    // A tap claiming a slotless row for the morning slot: the observed
    // schedule is null.
    await changeEntry(
      'e9',
      {
        schedule_id: 's1',
        status: 'taken',
        taken_at: `${DAY}T08:05:00.000Z`,
        expected_status: 'snoozed',
        expected_entry_date: DAY,
        expected_schedule_id: null,
      },
      { ...shownEntry, schedule_id: null }
    );
    const [row] = await rows();
    mock(updateEntry).mockClear();

    // Another client assigned the row to this slot before the replay:
    // the tap's guard was made against a slotless row, so the replay
    // must not re-attach over the change.
    mock(listMedications).mockResolvedValue([]);
    mock(listEntries).mockResolvedValue([serverRow({ schedule_id: 's1' })]);
    expect(await send(row)).toEqual({ outcome: 'conflict' });
    expect(updateEntry).not.toHaveBeenCalled();
  });

  it('reattaches a row that is still slotless, guarding the observed schedule', async () => {
    mock(updateEntry).mockRejectedValue(offline());
    await changeEntry(
      'e9',
      {
        schedule_id: 's1',
        status: 'taken',
        taken_at: `${DAY}T08:05:00.000Z`,
        expected_status: 'snoozed',
        expected_entry_date: DAY,
        expected_schedule_id: null,
      },
      { ...shownEntry, schedule_id: null }
    );
    const [row] = await rows();
    mock(updateEntry).mockClear();

    // The medication's one daily slot is known, so the still-slotless row
    // is placed for it: the tap's claim proceeds, guarded by the observed
    // (null) schedule.
    mock(listMedications).mockResolvedValue([
      {
        id: 'm1',
        user_id: 'u1',
        name: 'Lisinopril',
        display_name: null,
        type_id: 'pill',
        route_id: null,
        strength_value: null,
        strength_unit: null,
        dose_amount: 1,
        dose_unit: 'tablet',
        reason_text: null,
        effectiveness_rating: null,
        color: null,
        icon: null,
        photo_path: null,
        is_active: true,
        is_quick: false,
        is_glp1: false,
        notes: null,
        source: 'manual',
        custom_fields: {},
        created_at: `${DAY}T00:00:00.000Z`,
        updated_at: `${DAY}T00:00:00.000Z`,
        schedules: [
          { id: 's1', schedule_type_id: 'daily', time_of_day: '08:00' },
        ],
      },
    ]);
    mock(listEntries).mockResolvedValue([serverRow({ schedule_id: null })]);
    mock(updateEntry).mockResolvedValue(serverRow({ schedule_id: 's1' }));
    expect(await send(row)).toEqual({ outcome: 'synced' });
    expect(updateEntry).toHaveBeenCalledWith(
      'e9',
      expect.objectContaining({
        schedule_id: 's1',
        status: 'taken',
        expected_status: 'snoozed',
        expected_schedule_id: null,
      }),
      undefined
    );
  });
});

it('repeats an as-needed create under its key, then removes it', async () => {
  mock(createEntry).mockRejectedValueOnce(offline());
  const entry = await logEntry({
    medication_id: 'm1',
    status: 'prn_taken',
    entry_date: DAY,
  });
  const [row] = await rows();
  await db.run(`UPDATE outbox SET attempts = 1 WHERE id = ?`, [row.id]);
  await removeEntry(entry);

  const [waiting] = await rows();
  mock(createEntry).mockResolvedValue({ id: 'e1' });
  expect(await send(waiting)).toEqual({ outcome: 'synced' });
  expect(mock(createEntry).mock.calls[1][0].client_id).toBe(row.entityId);
  expect(deleteEntry).toHaveBeenCalledWith('e1', undefined);
});

describe('a journal note written offline', () => {
  const note = {
    entry_date: DAY,
    entry_time: '09:00',
    category: 'reflection',
    title: 'Trail',
    entry_text: 'Written with no signal',
    tags: [],
    is_draft: false,
    photos: [],
  };
  const filters = { startDate: DAY, endDate: DAY };

  beforeEach(() => {
    mock(createJournalEntry).mockRejectedValue(offline());
    mock(fetchJournalEntries).mockResolvedValue({
      entries: [],
      nextCursor: null,
    });
  });

  it('shows at once and uploads as one note with the later edit', async () => {
    const saved = await createJournalNote(note);
    await updateJournalNote(saved.id, { ...note, title: 'Ridge' });

    const listed = await readJournalEntries(filters);
    expect(listed.entries.map((entry) => entry.title)).toEqual(['Ridge']);

    const [row, ...others] = await rows();
    expect(others).toHaveLength(0);
    mock(createJournalEntry).mockResolvedValue({ id: 'server-1' });
    mock(updateJournalEntry).mockResolvedValue({});
    await send(row);

    expect(createJournalEntry).toHaveBeenLastCalledWith(
      { ...note, client_id: row.entityId },
      undefined
    );
    expect(updateJournalEntry).toHaveBeenCalledWith(
      'server-1',
      { ...note, title: 'Ridge' },
      undefined
    );
  });

  it('keeps the removal when the send may have reached the server', async () => {
    const saved = await createJournalNote(note);
    await removeJournalNote(saved.id);

    const [row] = await rows();
    expect(row.payload).toMatchObject({ deleted: true, submitted: true });
    expect((await readJournalEntries(filters)).entries).toHaveLength(0);
  });

  it('refuses an edit once the note has uploaded', async () => {
    const saved = await createJournalNote(note);
    await db.run(`UPDATE outbox SET status = 'synced'`);

    await expect(updateJournalNote(saved.id, note)).rejects.toThrow();
    await expect(removeJournalNote(saved.id)).rejects.toThrow();
    expect(await rows()).toHaveLength(0);
  });
});

it('never sends a queue-only log that could not be kept', async () => {
  await db.run(`DELETE FROM cache`);
  const send = jest.fn();

  await expect(
    createOrQueue({
      kind: 'symptom.log',
      entryDate: DAY,
      body: {},
      send,
      queued: (id) => id,
      queueOnly: true,
    })
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});

it('does not send a save once the account has changed', async () => {
  const send = jest.fn();

  await expect(
    createOrQueue({
      kind: 'symptom.log',
      entryDate: DAY,
      body: {},
      send,
      queued: (id) => id,
      startedUnder: accountGeneration() - 1,
    })
  ).rejects.toThrow('The account changed.');
  expect(send).not.toHaveBeenCalled();
});

it('reads a day the pack failed to save as unknown, unless a log waits', async () => {
  await putCacheRows(db, 's1', CACHE_COLLECTIONS.pack, [
    {
      key: WELLNESS_PACK_KEY,
      payload: { completedAt: 1, missed: [CACHE_COLLECTIONS.checkInDay] },
    },
  ]);
  mock(fetchMeasurements).mockRejectedValue(offline());

  await expect(readCheckInDay(DAY)).rejects.toThrow();
  mock(upsertCheckIn).mockRejectedValue(offline());
  await saveCheckIn({ entryDate: DAY, weight: 70 });
  await expect(readCheckInDay(DAY)).resolves.toMatchObject({ weight: 70 });
});

describe('a save that needs two requests', () => {
  const symptom = { symptom_name_snapshot: 'Headache' } as Parameters<
    typeof logSymptom
  >[0];
  const definition = { name: 'headache' } as NonNullable<
    Parameters<typeof logSymptom>[1]
  >;

  it('sends both to the server read at the start', async () => {
    mock(saveSymptomDefinition).mockResolvedValue({ id: 'def' });
    mock(logSymptomEntry).mockResolvedValue({ id: 'entry' });

    await logSymptom(symptom, definition);

    expect(mock(saveSymptomDefinition).mock.calls[0][1]).toEqual({ id: 's1' });
    expect(mock(logSymptomEntry).mock.calls[0][1]).toEqual({ id: 's1' });
  });

  it('sends nothing when there is no server to read', async () => {
    const storage = jest.requireMock('../../src/services/storage');
    mock(storage.getActiveServerConfig).mockResolvedValue(null);

    await expect(logSymptom(symptom, definition)).rejects.toThrow(
      'Server configuration not found.'
    );
    await expect(
      saveScore({
        entryDate: DAY,
        categoryId: 'c1',
        category: { name: 'Nausea' } as Parameters<
          typeof saveScore
        >[0]['category'],
        value: '2',
      })
    ).rejects.toThrow('Server configuration not found.');
    expect(saveSymptomDefinition).not.toHaveBeenCalled();
    expect(logSymptomEntry).not.toHaveBeenCalled();
    expect(saveCustomMeasurement).not.toHaveBeenCalled();
  });
});

describe('a score in a category only the phone has', () => {
  const category = { name: 'Nausea' } as Parameters<
    typeof saveScore
  >[0]['category'];

  it('keeps what adds the category through a clear and a new value', async () => {
    mock(createCustomCategory).mockRejectedValue(offline());
    await saveScore({ entryDate: DAY, category, value: '2' });
    const categoryId = 'new:Nausea';

    await clearDailyCustomMeasurement({
      id: 'pending-x',
      entryDate: DAY,
      categoryId,
    });
    await saveDailyCustomMeasurement({
      category_id: categoryId,
      value: '5',
      entry_date: DAY,
    } as Parameters<typeof saveDailyCustomMeasurement>[0]);

    const [row, ...others] = await rows();
    expect(others).toHaveLength(0);
    expect(row.payload).toMatchObject({ value: '5', category });
  });

  it('is not saved for another account than it was started for', async () => {
    await expect(
      saveScore({
        entryDate: DAY,
        category,
        value: '2',
        startedUnder: accountGeneration() - 1,
      })
    ).rejects.toThrow();
    expect(createCustomCategory).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(0);
  });
});

describe('when the server is already known unreachable', () => {
  afterEach(() => {
    setServerKnownUnreachable(false);
  });

  it('queues a scheduled dose without calling the server (even if a proxy would 404)', async () => {
    setServerKnownUnreachable(true);
    mock(createEntry).mockRejectedValue(
      new ApiError('404 page not found', 404)
    );
    const fallbackUsed = jest.fn();
    const unsubscribe = subscribeOfflineFallbackUsed(fallbackUsed);
    try {
      const entry = await logEntry({ ...dose, status: 'taken' });
      expect(entry.id).toMatch(/^pending-/);
      expect(createEntry).not.toHaveBeenCalled();
      expect(fallbackUsed).toHaveBeenCalledTimes(1);

      const [row] = await rows();
      expect(row.kind).toBe(MEDICATION_DOSE_SET);
      expect(
        (row.payload as DosePayload & { submitted?: boolean }).submitted
      ).toBeUndefined();

      // Never sent, so unlogging while still offline drops the row cleanly.
      await removeEntry(entry);
      expect(await rows()).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it('queues a check-in without calling the server', async () => {
    setServerKnownUnreachable(true);
    mock(upsertCheckIn).mockRejectedValue(
      new ApiError('404 page not found', 404)
    );

    await saveCheckIn({ entryDate: DAY, weight: 70 });

    expect(upsertCheckIn).not.toHaveBeenCalled();
    const [row] = await rows();
    expect(row.payload).toEqual({ entryDate: DAY, fields: { weight: 70 } });
  });

  it('does not fall through to the server if the account changes while queueing', async () => {
    setServerKnownUnreachable(true);
    const storage = jest.requireMock('../../src/services/storage');
    mock(storage.getActiveServerConfigId)
      // First two calls are waitingRow and parentRow inside sendOrQueue; third
      // call is inside queueWellness so this exercises the post-queue check.
      .mockResolvedValueOnce('s1')
      .mockResolvedValueOnce('s1')
      .mockImplementationOnce(async () => {
        bumpAccountGeneration();
        return 's1';
      });

    await expect(saveCheckIn({ entryDate: DAY, weight: 70 })).rejects.toThrow(
      'The account changed. Nothing was saved.'
    );
    expect(storage.getActiveServerConfigId).toHaveBeenCalledTimes(3);
    expect(upsertCheckIn).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(0);
  });
});
