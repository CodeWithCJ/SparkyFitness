import * as SecureStore from 'expo-secure-store';
import { ApiError } from '../../src/services/api/errors';
import {
  createLiveShare,
  deleteLiveShare,
  finishLiveShare,
  sendLivePosition,
} from '../../src/services/api/liveShareApi';
import {
  getGpsRecordingSnapshot,
  hydrate,
  type RecordingSession,
} from '../../src/services/gpsRecordingService';
import {
  initLiveShare,
  resetLiveShareForTests,
  startLiveShare,
  stopLiveShare,
} from '../../src/services/liveShareService';
import { addLog } from '../../src/services/LogService';
import type { RecordedPoint } from '../../src/utils/gpsRecording';

const mockListeners = new Set<() => void>();
jest.mock('../../src/services/gpsRecordingService', () => ({
  elapsedSeconds: jest.fn(() => 754.6),
  getGpsRecordingSnapshot: jest.fn(),
  hydrate: jest.fn(() => Promise.resolve()),
  subscribeGpsRecording: (listener: () => void) => {
    mockListeners.add(listener);
    return () => mockListeners.delete(listener);
  },
}));
jest.mock('../../src/services/api/liveShareApi', () => ({
  createLiveShare: jest.fn(),
  deleteLiveShare: jest.fn(),
  finishLiveShare: jest.fn(),
  sendLivePosition: jest.fn(),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
const mockConfig = { id: 'server-1', url: 'https://fit.example.com' };
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(() => Promise.resolve(mockConfig)),
  getAllServerConfigs: jest.fn(() => Promise.resolve([mockConfig])),
}));

const START = Date.parse('2026-12-30T10:00:00Z');
const URL = 'https://fit.example.com/live#secret-token';
const offline = new Error('Network request failed');

const point = (seconds: number, metersNorth: number): RecordedPoint => ({
  t: START + seconds * 1000,
  lat: 52 + metersNorth / 111_194.9,
  lon: 4.9,
  alt: null,
  hacc: 5,
  vacc: null,
  speed: null,
  course: null,
  seg: 0,
});

const recording = (
  overrides: Partial<RecordingSession> = {}
): RecordingSession => ({
  id: 'rec-1',
  activity: 'run',
  status: 'recording',
  startedAt: START,
  finishedAt: null,
  pausedAt: null,
  pausedMs: 0,
  seg: 0,
  savedEntryId: null,
  ...overrides,
});

const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

/** What the recording service does after a fix or a button. */
async function publish(
  session: RecordingSession | null,
  points: RecordedPoint[] = []
) {
  jest.mocked(getGpsRecordingSnapshot).mockReturnValue({ session, points });
  mockListeners.forEach((listener) => listener());
  await flush();
}

const sent = () =>
  jest.mocked(sendLivePosition).mock.calls.map(([, , body]) => body);

beforeEach(async () => {
  jest.useFakeTimers({ now: START });
  jest.clearAllMocks();
  mockListeners.clear();
  resetLiveShareForTests();
  await SecureStore.deleteItemAsync('live_share');
  jest
    .mocked(getGpsRecordingSnapshot)
    .mockReturnValue({ session: null, points: [] });
  jest.mocked(hydrate).mockResolvedValue();
  jest.mocked(sendLivePosition).mockResolvedValue();
  jest.mocked(finishLiveShare).mockResolvedValue();
  jest.mocked(deleteLiveShare).mockResolvedValue();
  jest.mocked(createLiveShare).mockResolvedValue({
    id: 'share-1',
    url: URL,
    expires_at: new Date(START + 4 * 3_600_000).toISOString(),
  });
  initLiveShare();
  await flush();
});
afterEach(() => jest.useRealTimers());

const share = async () => {
  await startLiveShare({ activity: 'run' });
  await flush();
};

it('sends nothing at all while nothing is shared', async () => {
  await publish(recording(), [point(0, 0)]);
  await publish(recording({ status: 'finished' }), [point(0, 0)]);
  expect(sendLivePosition).not.toHaveBeenCalled();
  expect(finishLiveShare).not.toHaveBeenCalled();
});

it('sends the newest position about every 15 seconds', async () => {
  await share();
  const points = [point(0, 0)];
  await publish(recording(), points);
  for (let second = 1; second <= 31; second++) {
    jest.setSystemTime(START + second * 1000);
    points.push(point(second, second * 3));
    await publish(recording(), [...points]);
  }
  expect(sent()).toHaveLength(3);
  expect(sent()[2]).toEqual({
    activity: 'run',
    position: { lat: point(30, 90).lat, lon: 4.9 },
    position_age_seconds: 0,
    on_trail: false,
    trail_gap: false,
    paused: false,
    elapsed_seconds: 754,
    distance_meters: expect.any(Number),
  });
});

it('leaves positions near the start out of the trail, on the way back too', async () => {
  await share();
  const points: RecordedPoint[] = [];
  for (const [i, meters] of [0, 150, 250, 150].entries()) {
    jest.setSystemTime(START + i * 60_000);
    points.push(point(i * 60, meters));
    await publish(recording(), [...points]);
  }
  expect(sent().map((body) => body.on_trail)).toEqual([
    false,
    false,
    true,
    false,
  ]);
});

it('tells of a pause at once, without calling the old position new', async () => {
  await share();
  await publish(recording(), [point(0, 0)]);
  jest.setSystemTime(START + 3000);
  await publish(recording({ status: 'paused' }), [point(0, 0)]);
  expect(sent()[1]).toMatchObject({ paused: true, position: null });
});

it('gives the real age of a position found after a restart', async () => {
  await share();
  jest.setSystemTime(START + 600_000);
  await publish(recording(), [point(0, 0)]);
  expect(sent()[0]?.position_age_seconds).toBe(600);
});

it('drops a position that could not be sent and goes on with the next', async () => {
  jest.mocked(sendLivePosition).mockRejectedValueOnce(offline);
  await share();
  await publish(recording(), [point(0, 0)]);
  jest.setSystemTime(START + 15_000);
  await publish(recording(), [point(0, 0), point(15, 40)]);
  expect(sent()).toHaveLength(2);
  expect(sent()[1]?.position?.lat).toBe(point(15, 40).lat);
});

it('never makes the recording wait, even when a send hangs', async () => {
  jest.mocked(sendLivePosition).mockReturnValue(new Promise(() => {}));
  await share();
  jest
    .mocked(getGpsRecordingSnapshot)
    .mockReturnValue({ session: recording(), points: [point(0, 0)] });
  // The listener is what the recording calls: it returns nothing to await.
  mockListeners.forEach((listener) => expect(listener()).toBeUndefined());
  await flush();
  await publish(recording(), [point(0, 0), point(20, 60)]);
  expect(sendLivePosition).toHaveBeenCalledTimes(1);
});

it.each([
  ['finished', recording({ status: 'finished' })],
  ['discarded', null],
  ['replaced by another', recording({ id: 'rec-2' })],
])('ends the share when the recording is %s', async (_name, next) => {
  await share();
  await publish(recording(), [point(0, 0)]);
  await publish(next);
  expect(finishLiveShare).toHaveBeenCalledWith(mockConfig, 'share-1');
  expect(await SecureStore.getItemAsync('live_share')).toBeNull();
});

it('keeps trying to end a share until the server hears it', async () => {
  jest.mocked(finishLiveShare).mockRejectedValueOnce(offline);
  await share();
  await publish(recording(), [point(0, 0)]);
  await publish(recording({ status: 'finished' }));
  expect(finishLiveShare).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(30_000);
  await flush();
  expect(finishLiveShare).toHaveBeenCalledTimes(2);
  expect(await SecureStore.getItemAsync('live_share')).toBeNull();
});

it('stops at once, and sends no more even if the server is away', async () => {
  jest.mocked(deleteLiveShare).mockRejectedValue(offline);
  await share();
  await publish(recording(), [point(0, 0)]);
  await expect(stopLiveShare()).resolves.toBe(false);
  jest.setSystemTime(START + 60_000);
  await publish(recording(), [point(0, 0), point(60, 200)]);
  expect(sendLivePosition).toHaveBeenCalledTimes(1);
  jest.mocked(deleteLiveShare).mockResolvedValue();
  await expect(stopLiveShare()).resolves.toBe(true);
});

it('forgets a share the server has ended', async () => {
  jest
    .mocked(sendLivePosition)
    .mockRejectedValue(new ApiError('gone', 404, ''));
  await share();
  await publish(recording(), [point(0, 0)]);
  expect(await SecureStore.getItemAsync('live_share')).toBeNull();
});

it('sends nothing once the time limit has passed', async () => {
  await share();
  jest.setSystemTime(START + 4 * 3_600_000);
  await publish(recording(), [point(0, 0)]);
  expect(sendLivePosition).not.toHaveBeenCalled();
  expect(await SecureStore.getItemAsync('live_share')).toBeNull();
});

it('goes on after the app was killed, once the recording is loaded', async () => {
  await share();
  await publish(recording(), [point(0, 0)]);
  resetLiveShareForTests();
  mockListeners.clear();
  jest
    .mocked(getGpsRecordingSnapshot)
    .mockReturnValue({ session: null, points: [] });
  jest.mocked(hydrate).mockImplementation(async () => {
    jest.mocked(getGpsRecordingSnapshot).mockReturnValue({
      session: recording(),
      points: [point(0, 0), point(30, 90)],
    });
  });
  jest.setSystemTime(START + 30_000);
  initLiveShare();
  await flush();
  expect(finishLiveShare).not.toHaveBeenCalled();
  expect(sendLivePosition).toHaveBeenCalledTimes(2);
});

it('never logs the link or a position', async () => {
  jest.mocked(sendLivePosition).mockRejectedValue(new Error(URL));
  jest.mocked(finishLiveShare).mockRejectedValue(new Error(URL));
  await share();
  await publish(recording(), [point(0, 0)]);
  await publish(recording({ status: 'finished' }));
  const logged = JSON.stringify(jest.mocked(addLog).mock.calls);
  expect(logged).not.toContain('secret-token');
  expect(logged).not.toContain('4.9');
});
