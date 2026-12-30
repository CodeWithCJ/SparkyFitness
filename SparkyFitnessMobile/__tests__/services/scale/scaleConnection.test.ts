import { connectPairedScale } from '../../../src/services/scale/scaleConnection';
import type { ConnectResult } from '../../../src/services/scale/bleTransport';
import {
  connectScale,
  ensureBluetoothAccess,
} from '../../../src/services/scale/bleTransport';
import { getDriverById } from '../../../src/services/scale/scaleRegistry';
import type { ScaleDriver } from '../../../src/services/scale/ScaleDriver';
import { flushPromises } from '../../helpers/fakeScaleTransport';

jest.mock('../../../src/services/scale/bleTransport');
jest.mock('../../../src/services/scale/scaleRegistry');
jest.mock('../../../src/services/LogService', () => ({
  addLog: jest.fn(async () => undefined),
}));

const mockAccess = ensureBluetoothAccess as jest.MockedFunction<
  typeof ensureBluetoothAccess
>;
const mockConnect = connectScale as jest.MockedFunction<typeof connectScale>;
const mockGetDriver = getDriverById as jest.MockedFunction<
  typeof getDriverById
>;

const paired = {
  driverId: 'renpho-calibra-plus',
  deviceId: 'AA',
  name: 'R-MSK03',
};

describe('connectPairedScale', () => {
  const start = jest.fn(async () => undefined);
  const stop = jest.fn(async () => undefined);
  const disconnect = jest.fn(async () => undefined);
  const driver: ScaleDriver = {
    id: 'renpho-calibra-plus',
    displayName: 'Renpho Calibra+',
    matches: () => true,
    openSession: () => ({ start, stop }),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetDriver.mockReturnValue(driver);
    mockAccess.mockResolvedValue('ready');
    mockConnect.mockResolvedValue({
      kind: 'connected',
      connection: { transport: {} as never, disconnect },
    });
  });

  it('reports Bluetooth being off or permission refused without connecting', async () => {
    mockAccess.mockResolvedValueOnce('bluetooth-off');
    await expect(connectPairedScale(paired, jest.fn())).resolves.toEqual({
      kind: 'failed',
      reason: 'bluetooth-off',
    });
    mockAccess.mockResolvedValueOnce('permission-denied');
    await expect(connectPairedScale(paired, jest.fn())).resolves.toEqual({
      kind: 'failed',
      reason: 'permission-denied',
    });
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('maps a failed connection and an unknown driver to not-found', async () => {
    mockConnect.mockResolvedValueOnce({ kind: 'failed', message: 'timed out' });
    await expect(connectPairedScale(paired, jest.fn())).resolves.toEqual({
      kind: 'failed',
      reason: 'not-found',
    });
    mockGetDriver.mockReturnValueOnce(null);
    await expect(connectPairedScale(paired, jest.fn())).resolves.toEqual({
      kind: 'failed',
      reason: 'not-found',
    });
  });

  describe('overlapping attempts at the same scale', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    const link = { transport: {} as never };

    it('waits for an earlier attempt to be closed before connecting again', async () => {
      let finishFirst: (result: ConnectResult) => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () =>
          new Promise<ConnectResult>((resolve) => {
            finishFirst = resolve;
          })
      );
      const first = connectPairedScale(paired, jest.fn());
      const second = connectPairedScale(paired, jest.fn());
      await flushPromises();
      expect(mockConnect).toHaveBeenCalledTimes(1);

      finishFirst({ kind: 'connected', connection: { ...link, disconnect } });
      const firstOutcome = await first;
      await flushPromises();
      expect(mockConnect).toHaveBeenCalledTimes(1); // still waiting: the first link is open

      if (firstOutcome.kind !== 'connected')
        throw new Error('expected a connection');
      await firstOutcome.close();
      const secondOutcome = await second;
      expect(mockConnect).toHaveBeenCalledTimes(2);
      if (secondOutcome.kind === 'connected') await secondOutcome.close();
      expect(disconnect.mock.invocationCallOrder[0]).toBeLessThan(
        mockConnect.mock.invocationCallOrder[1]
      );
    });

    it('does not wait for an earlier attempt that failed', async () => {
      mockConnect.mockResolvedValueOnce({
        kind: 'failed',
        message: 'timed out',
      });
      await connectPairedScale(paired, jest.fn());
      const second = await connectPairedScale(paired, jest.fn());
      expect(mockConnect).toHaveBeenCalledTimes(2);
      expect(second.kind).toBe('connected');
      if (second.kind === 'connected') await second.close();
    });

    it('fails instead of opening a second connection when an earlier attempt never closes', async () => {
      jest.useFakeTimers();
      const first = await connectPairedScale(paired, jest.fn());
      const second = connectPairedScale(paired, jest.fn());
      await flushPromises();
      expect(mockConnect).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(5000);
      const secondOutcome = await second;
      expect(secondOutcome).toEqual({ kind: 'failed', reason: 'not-found' });
      expect(mockConnect).toHaveBeenCalledTimes(1);

      // A third attempt started while the first is still open must also wait
      // rather than slipping past the timed-out waiter.
      const third = connectPairedScale(paired, jest.fn());
      await flushPromises();
      expect(mockConnect).toHaveBeenCalledTimes(1);

      if (first.kind === 'connected') await first.close();
      const thirdOutcome = await third;
      expect(mockConnect).toHaveBeenCalledTimes(2);
      expect(thirdOutcome.kind).toBe('connected');
      if (thirdOutcome.kind === 'connected') await thirdOutcome.close();
    });

    it('releases ownership on passive disconnect without affecting a newer attempt', async () => {
      jest.useFakeTimers();
      let emitFirst: (event: { kind: 'disconnected' }) => void = () =>
        undefined;
      start.mockImplementationOnce(async (cb) => {
        emitFirst = cb as typeof emitFirst;
      });
      await connectPairedScale(paired, jest.fn());
      emitFirst({ kind: 'disconnected' });

      let emitSecond: (event: { kind: 'disconnected' }) => void = () =>
        undefined;
      start.mockImplementationOnce(async (cb) => {
        emitSecond = cb as typeof emitSecond;
      });
      const secondOutcome = await connectPairedScale(paired, jest.fn());
      expect(secondOutcome.kind).toBe('connected');
      expect(mockConnect).toHaveBeenCalledTimes(2);

      // A stale disconnect from attempt 1 must not release attempt 2.
      emitFirst({ kind: 'disconnected' });
      const third = connectPairedScale(paired, jest.fn());
      await flushPromises();
      expect(mockConnect).toHaveBeenCalledTimes(2);

      emitSecond({ kind: 'disconnected' });
      const thirdOutcome = await third;
      expect(mockConnect).toHaveBeenCalledTimes(3);
      expect(thirdOutcome.kind).toBe('connected');
      if (thirdOutcome.kind === 'connected') await thirdOutcome.close();
    });

    it('waits for pending startup cleanup when disconnect fires before start rejects', async () => {
      let rejectStart: (error: Error) => void = () => undefined;
      let emitStart: (event: { kind: 'disconnected' }) => void = () =>
        undefined;
      start.mockImplementationOnce(
        (cb) =>
          new Promise<void>((_resolve, reject) => {
            emitStart = cb as typeof emitStart;
            rejectStart = reject;
          })
      );

      let retryPromise: ReturnType<typeof connectPairedScale> | null = null;
      const firstPromise = connectPairedScale(paired, (event) => {
        if (event.kind === 'disconnected') {
          retryPromise = connectPairedScale(paired, jest.fn());
        }
      });
      await flushPromises();
      expect(mockConnect).toHaveBeenCalledTimes(1);

      emitStart({ kind: 'disconnected' });
      await flushPromises();
      expect(mockConnect).toHaveBeenCalledTimes(1);

      rejectStart(new Error('startup aborted'));
      const firstOutcome = await firstPromise;
      expect(firstOutcome).toEqual({ kind: 'failed', reason: 'not-found' });
      expect(disconnect).toHaveBeenCalledTimes(1);

      const secondOutcome = await retryPromise!;
      expect(mockConnect).toHaveBeenCalledTimes(2);
      expect(disconnect.mock.invocationCallOrder[0]).toBeLessThan(
        mockConnect.mock.invocationCallOrder[1]
      );
      if (secondOutcome.kind === 'connected') await secondOutcome.close();
    });

    it('returns failed and cleans up when disconnect fires before start resolves', async () => {
      let resolveStart: () => void = () => undefined;
      let emitStart: (event: { kind: 'disconnected' }) => void = () =>
        undefined;
      start.mockImplementationOnce(
        (cb) =>
          new Promise<void>((resolve) => {
            emitStart = cb as typeof emitStart;
            resolveStart = resolve;
          })
      );

      let retryPromise: ReturnType<typeof connectPairedScale> | null = null;
      const firstPromise = connectPairedScale(paired, (event) => {
        if (event.kind === 'disconnected') {
          retryPromise = connectPairedScale(paired, jest.fn());
        }
      });
      await flushPromises();
      expect(mockConnect).toHaveBeenCalledTimes(1);

      emitStart({ kind: 'disconnected' });
      await flushPromises();
      expect(mockConnect).toHaveBeenCalledTimes(1);

      resolveStart();
      const firstOutcome = await firstPromise;
      expect(firstOutcome).toEqual({ kind: 'failed', reason: 'not-found' });
      expect(stop).toHaveBeenCalledTimes(1);
      expect(disconnect).toHaveBeenCalledTimes(1);

      const secondOutcome = await retryPromise!;
      expect(mockConnect).toHaveBeenCalledTimes(2);
      expect(disconnect.mock.invocationCallOrder[0]).toBeLessThan(
        mockConnect.mock.invocationCallOrder[1]
      );
      if (secondOutcome.kind === 'connected') await secondOutcome.close();
    });
  });

  it('stops the session and disconnects when session.start rejects', async () => {
    start.mockRejectedValueOnce(new Error('handshake failed'));
    await expect(connectPairedScale(paired, jest.fn())).resolves.toEqual({
      kind: 'failed',
      reason: 'not-found',
    });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('starts the session with the event callback and closes session then link', async () => {
    const onEvent = jest.fn();
    let forwarded: Parameters<typeof connectPairedScale>[1] = () => undefined;
    start.mockImplementationOnce(async (cb) => {
      forwarded = cb;
    });
    const outcome = await connectPairedScale(paired, onEvent);
    expect(start).toHaveBeenCalledTimes(1);
    forwarded({ kind: 'live', grams: 42 });
    expect(onEvent).toHaveBeenCalledWith({ kind: 'live', grams: 42 });
    if (outcome.kind !== 'connected') throw new Error('expected a connection');
    await outcome.close();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
