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
  addMedication,
  addSchedule,
  changeMedication,
  removeMedication,
  saveStock,
} from '../../src/offline/medicationSetup';
import {
  logEntry,
  readMedicationEntries,
  readMedications,
} from '../../src/offline/medicationOffline';
import {
  MEDICATION_DOSE_SET,
  MEDICATION_SETUP,
  SCHEDULE_SETUP,
  STOCK_REFILL,
  STOCK_SET,
} from '../../src/offline/wellnessQueue';
import { CACHE_COLLECTIONS } from '../../src/offline/collections';
import { DOSE_HISTORY_KEY } from '../../src/offline/wellnessReads';
import {
  createMedication,
  createSchedule,
  listEntries,
  listMedications,
  updateMedicationStock,
} from '../../src/services/api/medicationsApi';
import { ApiError } from '../../src/services/api/errors';
import { createTestDb } from '../helpers/offlineTestDb';
import type { OfflineDb, OutboxRow } from '../../src/offline/types';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfigId: jest.fn(async () => 's1'),
  getActiveServerConfig: jest.fn(async () => ({ id: 's1' })),
}));
jest.mock('../../src/services/api/measurementsApi');
jest.mock('../../src/services/api/medicationsApi');
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

const DAY = '2026-12-22';
const offline = () => new TypeError('Network request failed');
const mock = (fn: unknown) => fn as jest.Mock;

let db: OfflineDb;

beforeEach(async () => {
  jest.resetAllMocks();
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
  for (const fn of [
    createMedication,
    createSchedule,
    listEntries,
    listMedications,
    updateMedicationStock,
  ]) {
    mock(fn).mockRejectedValue(offline());
  }
});

const rows = () => listUnconfirmedOutbox(db, 's1');
const send = (row: OutboxRow) =>
  getOutboxHandler(row.kind)!.send(row, { serverConfig: undefined });
const sendKind = async (kind: string) =>
  send((await rows()).find((row) => row.kind === kind)!);

test('a medication, its schedule and a dose added offline wait in order', async () => {
  const med = await addMedication({ name: 'Iron' });
  const schedule = await addSchedule(med.id, { time_of_day: '08:00' });
  await logEntry({
    medication_id: med.id,
    schedule_id: schedule.id,
    status: 'taken',
    entry_date: DAY,
  });

  const waiting = await rows();
  // Rows made in the same millisecond list in either order; `dependsOn` is
  // what orders the uploads.
  const of = (kind: string) => waiting.find((row) => row.kind === kind)!;
  expect(waiting).toHaveLength(3);
  expect(of(SCHEDULE_SETUP).dependsOn).toBe(of(MEDICATION_SETUP).id);
  expect(of(MEDICATION_DOSE_SET).dependsOn).toBe(of(SCHEDULE_SETUP).id);

  const [read] = await readMedications();
  expect(read).toMatchObject({ id: med.id, name: 'Iron' });
  expect(read.schedules?.map((s) => s.id)).toEqual([schedule.id]);
});

test('uploads with the id the phone picked', async () => {
  const med = await addMedication({ name: 'Iron' });
  mock(createMedication).mockResolvedValue({ id: med.id });

  await sendKind(MEDICATION_SETUP);

  expect(createMedication).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: med.id, name: 'Iron' }),
    undefined
  );
});

test('an older server id replaces the phone id in everything still waiting', async () => {
  const storage = jest.requireMock('../../src/services/storage');
  const med = await addMedication({ name: 'Iron' });
  await addSchedule(med.id, { time_of_day: '08:00' });
  mock(createMedication).mockResolvedValue({ id: 'server-id' });
  const config = await storage.getActiveServerConfig();

  const row = (await rows()).find((r) => r.kind === MEDICATION_SETUP)!;
  await getOutboxHandler(row.kind)!.send(row, { serverConfig: config });

  const child = (await rows()).find((r) => r.kind === SCHEDULE_SETUP)!;
  expect(child.payload).toMatchObject({ medicationId: 'server-id' });
});

test('deleting it forgets what was waiting to hang off it', async () => {
  const med = await addMedication({ name: 'Iron' });
  await addSchedule(med.id, { time_of_day: '08:00' });
  await changeMedication(med.id, { notes: 'with food' });

  await removeMedication(med.id);

  // The add was already tried, so the server is still told to delete it.
  const waiting = await rows();
  expect(waiting.map((row) => row.kind)).toEqual([MEDICATION_SETUP]);
  expect(waiting[0].payload).toMatchObject({ deleted: true });
  expect(await readMedications()).toEqual([]);
});

test('a new stock count replaces refills that have not uploaded', async () => {
  const med = await addMedication({ name: 'Iron' });
  await saveStock(med.id, { add: 10 });
  await saveStock(med.id, { quantity: 30 });

  const kinds = (await rows()).map((row) => row.kind);
  expect(kinds).toContain(STOCK_SET);
  expect(kinds).not.toContain(STOCK_REFILL);
  expect((await readMedications())[0].stock_quantity).toBe(30);
});

test('stock is resent without the new keys to a server that refuses them', async () => {
  const med = await addMedication({ name: 'Iron' });
  await saveStock(med.id, { quantity: 30 });
  mock(updateMedicationStock)
    .mockRejectedValueOnce(new ApiError('bad', 400, ''))
    .mockResolvedValue({ id: med.id });

  await sendKind(STOCK_SET);

  expect(updateMedicationStock).toHaveBeenLastCalledWith(
    med.id,
    { quantity: 30 },
    undefined
  );
});

test('days before the saved dose history are unknown, not empty', async () => {
  await putCacheRows(db, 's1', CACHE_COLLECTIONS.medicationEntriesDay, [
    { key: DAY, payload: [] },
  ]);
  await putCacheRows(db, 's1', CACHE_COLLECTIONS.pack, [
    { key: DOSE_HISTORY_KEY, payload: { since: '2026-10-01' } },
  ]);

  await expect(
    readMedicationEntries({ fromDate: '2026-10-01', toDate: DAY })
  ).resolves.toEqual([]);
  await expect(
    readMedicationEntries({ fromDate: '2026-09-30', toDate: DAY })
  ).rejects.toThrow('Network request failed');
});

test('a refill waits for a count that has not uploaded', async () => {
  const med = await addMedication({ name: 'Iron' });
  await saveStock(med.id, { quantity: 30 });
  await saveStock(med.id, { add: 10 });

  const waiting = await rows();
  const of = (kind: string) => waiting.find((row) => row.kind === kind)!;
  expect(of(STOCK_REFILL).dependsOn).toBe(of(STOCK_SET).id);
  expect((await readMedications())[0].stock_quantity).toBe(40);
});

test('a dose taken before a waiting count is not subtracted from it', async () => {
  const med = await addMedication({ name: 'Iron', dose_amount: 1 });
  await logEntry({
    medication_id: med.id,
    schedule_id: 'sch',
    status: 'taken',
    entry_date: DAY,
    taken_at: '2020-01-01T08:00:00.000Z',
  });
  await saveStock(med.id, { quantity: 30 });

  expect((await readMedications())[0].stock_remaining).toBe(30);
});
