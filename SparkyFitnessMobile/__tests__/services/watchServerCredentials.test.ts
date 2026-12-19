import { Platform } from 'react-native';
import WatchConnectivity from '../../modules/watch-connectivity';
import { getAuthHeaders } from '../../src/services/api/authService';
import {
  getActiveServerConfig,
  getActiveServerConfigId,
  getSavedActiveServerConfigId,
  proxyHeadersToRecord,
} from '../../src/services/storage';
import {
  isPayloadForActiveServer,
  recordSignedInWatchAccount,
  syncWatchServerCredentials,
} from '../../src/services/watchServerCredentials';

jest.mock('../../modules/watch-connectivity', () => ({
  __esModule: true,
  default: {
    setTelemetryOwner: jest.fn(async () => undefined),
    setServerCredentials: jest.fn(async () => undefined),
    clearServerCredentials: jest.fn(async () => undefined),
  },
}));

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
  getActiveServerConfigId: jest.fn(),
  getSavedActiveServerConfigId: jest.fn(),
  proxyHeadersToRecord: jest.fn(() => ({})),
}));

jest.mock('../../src/services/api/authService', () => ({
  getAuthHeaders: jest.fn(() => ({ Authorization: 'Bearer tok-123' })),
}));

describe('watchServerCredentials', () => {
  const originalPlatformOs = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(Platform, 'OS', {
      value: originalPlatformOs,
      configurable: true,
    });
  });

  afterAll(() => {
    Object.defineProperty(Platform, 'OS', {
      value: originalPlatformOs,
      configurable: true,
    });
  });

  describe('syncWatchServerCredentials', () => {
    it('only reads getActiveServerConfigId on iOS without calling native credential methods', async () => {
      Object.defineProperty(Platform, 'OS', {
        value: 'ios',
        configurable: true,
      });
      (getActiveServerConfigId as jest.Mock).mockResolvedValue('srv-ios');

      const ownerId = await syncWatchServerCredentials();

      expect(ownerId).toBe('srv-ios');
      expect(getActiveServerConfigId).toHaveBeenCalledTimes(1);
      expect(getActiveServerConfig).not.toHaveBeenCalled();
      expect(WatchConnectivity?.setTelemetryOwner).not.toHaveBeenCalled();
      expect(WatchConnectivity?.setServerCredentials).not.toHaveBeenCalled();
      expect(WatchConnectivity?.clearServerCredentials).not.toHaveBeenCalled();
    });

    it('sets telemetry owner and credentials from one ServerConfig snapshot on Android', async () => {
      Object.defineProperty(Platform, 'OS', {
        value: 'android',
        configurable: true,
      });
      const cfg = {
        id: 'srv-android',
        url: 'https://sparky.example.com/',
        proxyHeaders: [{ key: 'X-Proxy', value: '1' }],
      };
      (getActiveServerConfig as jest.Mock).mockResolvedValue(cfg);
      (proxyHeadersToRecord as jest.Mock).mockReturnValue({ 'X-Proxy': '1' });
      (getAuthHeaders as jest.Mock).mockReturnValue({
        Authorization: 'Bearer secret',
      });

      const ownerId = await syncWatchServerCredentials();

      expect(ownerId).toBe('srv-android');
      expect(getActiveServerConfig).toHaveBeenCalled();
      expect(getActiveServerConfigId).not.toHaveBeenCalled();
      expect(WatchConnectivity?.setTelemetryOwner).toHaveBeenCalledWith(
        'srv-android'
      );
      expect(WatchConnectivity?.setServerCredentials).toHaveBeenCalledWith(
        'https://sparky.example.com',
        {
          'X-Proxy': '1',
          Authorization: 'Bearer secret',
          'X-Meal-Model-Version': '2',
        },
        'srv-android'
      );
      expect(WatchConnectivity?.clearServerCredentials).not.toHaveBeenCalled();
    });

    it('skips superseded credential writes when overlapping syncs run', async () => {
      Object.defineProperty(Platform, 'OS', {
        value: 'android',
        configurable: true,
      });
      const cfgA = {
        id: 'srv-a',
        url: 'https://a.example.com',
        proxyHeaders: [],
      };
      const cfgB = {
        id: 'srv-b',
        url: 'https://b.example.com',
        proxyHeaders: [],
      };
      let currentCfg = cfgA;
      (getActiveServerConfig as jest.Mock).mockImplementation(
        async () => currentCfg
      );

      const first = syncWatchServerCredentials();
      currentCfg = cfgB;
      const second = syncWatchServerCredentials();

      const [firstOwner, secondOwner] = await Promise.all([first, second]);
      expect(firstOwner).toBe('srv-a');
      expect(secondOwner).toBe('srv-b');
      expect(WatchConnectivity?.setTelemetryOwner).toHaveBeenCalledTimes(1);
      expect(WatchConnectivity?.setTelemetryOwner).toHaveBeenLastCalledWith(
        'srv-b'
      );
      expect(WatchConnectivity?.setServerCredentials).toHaveBeenCalledTimes(1);
      expect(WatchConnectivity?.setServerCredentials).toHaveBeenLastCalledWith(
        'https://b.example.com',
        expect.any(Object),
        'srv-b'
      );
    });

    it('clears credentials on Android when no active server URL is present', async () => {
      Object.defineProperty(Platform, 'OS', {
        value: 'android',
        configurable: true,
      });
      (getActiveServerConfig as jest.Mock).mockResolvedValue(null);

      const ownerId = await syncWatchServerCredentials();

      expect(ownerId).toBeNull();
      expect(WatchConnectivity?.setTelemetryOwner).toHaveBeenCalledWith('');
      expect(WatchConnectivity?.clearServerCredentials).toHaveBeenCalledTimes(
        1
      );
      expect(WatchConnectivity?.setServerCredentials).not.toHaveBeenCalled();
    });
  });

  describe('isPayloadForActiveServer', () => {
    it('passes through payloads without an ownerId', async () => {
      expect(await isPayloadForActiveServer({})).toBe(true);
      expect(getActiveServerConfigId).not.toHaveBeenCalled();
    });

    it('accepts payloads whose ownerId matches the active server', async () => {
      (getActiveServerConfigId as jest.Mock).mockResolvedValue('srv-1');
      expect(await isPayloadForActiveServer({ ownerId: 'srv-1' })).toBe(true);
    });

    it('rejects payloads when ownerId mismatches or no server is active', async () => {
      (getActiveServerConfigId as jest.Mock).mockResolvedValue('srv-2');
      expect(await isPayloadForActiveServer({ ownerId: 'srv-1' })).toBe(false);

      (getActiveServerConfigId as jest.Mock).mockResolvedValue(null);
      expect(await isPayloadForActiveServer({ ownerId: 'srv-1' })).toBe(false);
    });
  });

  describe('recordSignedInWatchAccount', () => {
    const config = { id: 'srv-1', url: 'https://example.com' };

    beforeEach(() => {
      Object.defineProperty(Platform, 'OS', {
        value: 'android',
        configurable: true,
      });
    });

    it('signed out, answers null and touches nothing natively', async () => {
      (getSavedActiveServerConfigId as jest.Mock).mockResolvedValue(null);

      await expect(recordSignedInWatchAccount()).resolves.toBeNull();

      expect(WatchConnectivity?.setTelemetryOwner).not.toHaveBeenCalled();
      expect(WatchConnectivity?.setServerCredentials).not.toHaveBeenCalled();
      expect(WatchConnectivity?.clearServerCredentials).not.toHaveBeenCalled();
    });

    it('rejects, touching nothing natively, when the saved server cannot be read', async () => {
      (getSavedActiveServerConfigId as jest.Mock).mockResolvedValue('srv-1');
      (getActiveServerConfig as jest.Mock).mockResolvedValue(null);

      await expect(recordSignedInWatchAccount()).rejects.toThrow();

      expect(WatchConnectivity?.setTelemetryOwner).not.toHaveBeenCalled();
      expect(WatchConnectivity?.clearServerCredentials).not.toHaveBeenCalled();
    });

    it('records the signed-in owner and credentials, then answers it', async () => {
      (getSavedActiveServerConfigId as jest.Mock).mockResolvedValue('srv-1');
      (getActiveServerConfig as jest.Mock).mockResolvedValue(config);

      await expect(recordSignedInWatchAccount()).resolves.toBe('srv-1');

      expect(WatchConnectivity?.setTelemetryOwner).toHaveBeenCalledWith(
        'srv-1'
      );
      expect(WatchConnectivity?.setServerCredentials).toHaveBeenCalledWith(
        'https://example.com',
        expect.any(Object),
        'srv-1'
      );
      expect(WatchConnectivity?.clearServerCredentials).not.toHaveBeenCalled();
    });

    it('rejects when the native write failed, while a context push carries on', async () => {
      (getSavedActiveServerConfigId as jest.Mock).mockResolvedValue('srv-1');
      (getActiveServerConfig as jest.Mock).mockResolvedValue(config);
      (WatchConnectivity?.setServerCredentials as jest.Mock)
        .mockRejectedValueOnce(new Error('prefs gone'))
        .mockRejectedValueOnce(new Error('prefs gone'));

      // The credential copy is best effort for a push...
      await expect(syncWatchServerCredentials()).resolves.toBe('srv-1');
      // ...but a reader must not judge its data against an account that was
      // not recorded.
      await expect(recordSignedInWatchAccount()).rejects.toThrow(
        'The watch account could not be recorded natively'
      );

      // The next write that works records it.
      await expect(recordSignedInWatchAccount()).resolves.toBe('srv-1');
    });

    it('waits for a sync queued after its own, so a superseded call does not answer early', async () => {
      (getSavedActiveServerConfigId as jest.Mock).mockResolvedValue('srv-1');
      (getActiveServerConfig as jest.Mock).mockResolvedValue(config);
      const releases: (() => void)[] = [];
      (WatchConnectivity?.setServerCredentials as jest.Mock).mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            releases.push(resolve);
          })
      );
      const flush = async () => {
        for (let i = 0; i < 20; i++) await Promise.resolve();
      };

      let recorded = false;
      const recording = recordSignedInWatchAccount().then(() => {
        recorded = true;
      });
      // Recording's own sync is writing the credentials.
      await flush();
      expect(releases).toHaveLength(1);

      // A context push queues its sync behind it and supersedes it.
      const pushed = syncWatchServerCredentials();
      releases[0]();
      await flush();
      // Recording's own write is done, but the push's write has started and
      // not finished: recording must still be waiting.
      expect(releases).toHaveLength(2);
      expect(recorded).toBe(false);

      releases[1]();
      await Promise.all([recording, pushed]);
      expect(recorded).toBe(true);
    });
  });
});
