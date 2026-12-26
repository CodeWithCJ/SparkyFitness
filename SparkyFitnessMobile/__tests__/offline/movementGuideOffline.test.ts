import { __setOfflineDbForTests } from '../../src/offline/db';
import { putCacheRows } from '../../src/offline/cacheStore';
import { listUnconfirmedOutbox } from '../../src/offline/outbox';
import {
  __clearOutboxHandlersForTests,
  getOutboxHandler,
} from '../../src/offline/handlers/registry';
import { registerMovementGuideHandlers } from '../../src/offline/handlers/movementGuide';
import {
  removeGuide,
  saveGuideOrQueue,
  withWaitingGuides,
} from '../../src/offline/movementGuideOffline';
import {
  IDENTITY_COLLECTION,
  IDENTITY_KEY,
} from '../../src/offline/syncEngine';
import {
  deleteMovementGuide,
  fetchMovementGuides,
  saveMovementGuide,
} from '../../src/services/api/movementGuidesApi';
import { ApiError } from '../../src/services/api/errors';
import { createTestDb } from '../helpers/offlineTestDb';
import type { OfflineDb } from '../../src/offline/types';
import type { SaveMovementGuideBody } from '@workspace/shared';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfigId: jest.fn(async () => 's1'),
  getActiveServerConfig: jest.fn(async () => ({ id: 's1' })),
}));
jest.mock('../../src/services/api/movementGuidesApi');
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

const offline = () => new TypeError('Network request failed');
const mock = (fn: unknown) => fn as jest.Mock;

const body = (reps: number): SaveMovementGuideBody => ({
  exercise_id: '11111111-1111-4111-8111-111111111111',
  source: 'camera',
  view: 'side',
  guide: {
    kind: 'camera',
    version: 1,
    joint: 'knee',
    sideRule: 'together',
    startsAt: 'straight',
    minSwing: 40,
    view: 'side',
    range: { low: 80, high: 170 },
    repMs: 2500,
    reps,
  },
});

let db: OfflineDb;

beforeEach(async () => {
  jest.resetAllMocks();
  const storage = jest.requireMock('../../src/services/storage');
  mock(storage.getActiveServerConfigId).mockResolvedValue('s1');
  mock(storage.getActiveServerConfig).mockResolvedValue({ id: 's1' });
  db = await createTestDb();
  __setOfflineDbForTests(db);
  __clearOutboxHandlersForTests();
  registerMovementGuideHandlers();
  await putCacheRows(db, 's1', IDENTITY_COLLECTION, [
    { key: IDENTITY_KEY, payload: { id: 'u1' } },
  ]);
});

const rows = () => listUnconfirmedOutbox(db, 's1');

it('keeps only the newest guide saved with no connection', async () => {
  mock(saveMovementGuide).mockRejectedValue(offline());
  await expect(saveGuideOrQueue(body(8))).resolves.toBe('kept');
  await expect(saveGuideOrQueue(body(10))).resolves.toBe('kept');

  expect(await rows()).toHaveLength(1);
  const { guides } = await withWaitingGuides({ guides: [] });
  expect(guides.map((guide) => guide.reps_taught)).toEqual([10]);
});

it('uploads the kept guide without the queue’s own fields', async () => {
  mock(saveMovementGuide).mockRejectedValueOnce(offline());
  await saveGuideOrQueue(body(8));
  const [row] = await rows();

  mock(saveMovementGuide).mockResolvedValue({});
  await expect(
    getOutboxHandler(row.kind)!.send(row, { serverConfig: undefined })
  ).resolves.toEqual({ outcome: 'synced' });
  expect(saveMovementGuide).toHaveBeenLastCalledWith(body(8), undefined);
});

it('does not keep a save the server refused', async () => {
  mock(saveMovementGuide).mockRejectedValue(new ApiError('bad', 400, 'bad'));
  await expect(saveGuideOrQueue(body(8))).rejects.toThrow();
  expect(await rows()).toHaveLength(0);
});

it('removes a waiting guide so it cannot upload later', async () => {
  mock(saveMovementGuide).mockRejectedValue(offline());
  await saveGuideOrQueue(body(8));
  const { guides } = await withWaitingGuides({ guides: [] });
  mock(fetchMovementGuides).mockResolvedValue({ guides: [] });

  await removeGuide(guides[0]);

  expect(await rows()).toHaveLength(0);
  expect(deleteMovementGuide).not.toHaveBeenCalled();
});
