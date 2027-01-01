import {
  syncHealthData as upload,
  checkServerConnection,
  HealthDataPayload,
  _fetchWithRetry as fetchWithRetry,
  CHUNK_SIZE,
  FETCH_TIMEOUT_MS,
  SESSION_CHUNK_SIZE,
} from '../../src/services/api/healthDataApi';
import {
  countJsonValues,
  OTHER_SOURCE_IDS_FIELD,
  unpackSourceIds,
  unpackWorkoutSeries,
} from '@workspace/shared';
import { TimeoutError } from '../../src/utils/concurrency';
import {
  getActiveServerConfig,
  ServerConfig,
} from '../../src/services/storage';
import { notifySessionExpired } from '../../src/services/api/authService';
import { ensureTimezoneBootstrapped } from '../../src/services/api/preferencesApi';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
  proxyHeadersToRecord: jest.requireActual('../../src/services/storage')
    .proxyHeadersToRecord,
}));

jest.mock('../../src/services/api/authService', () => {
  const actual = jest.requireActual('../../src/services/api/authService');
  return {
    ...actual,
    notifySessionExpired: jest.fn(),
  };
});

jest.mock('../../src/services/api/preferencesApi', () => ({
  ensureTimezoneBootstrapped: jest.fn(),
}));

const mockGetActiveServerConfig = getActiveServerConfig as jest.MockedFunction<
  typeof getActiveServerConfig
>;
const mockNotifySessionExpired = notifySessionExpired as jest.MockedFunction<
  typeof notifySessionExpired
>;
const mockEnsureTimezoneBootstrapped =
  ensureTimezoneBootstrapped as jest.MockedFunction<
    typeof ensureTimezoneBootstrapped
  >;

// Never answers; rejects like real fetch once the request is aborted.
const hangUntilAborted = (
  _url: string,
  options?: RequestInit
): Promise<never> =>
  new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      reject(err);
    });
  });

describe('healthDataApi', () => {
  const mockFetch = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    global.fetch = mockFetch;
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockEnsureTimezoneBootstrapped.mockResolvedValue('America/Chicago');
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('fetchWithRetry', () => {
    const retryConfig = {
      timeoutMs: 30_000,
      maxRetries: 3,
      baseDelayMs: 1_000,
    };

    test('returns response on first success', async () => {
      const mockResponse = { ok: true, status: 200 };
      mockFetch.mockResolvedValue(mockResponse);

      const result = await fetchWithRetry(
        'https://example.com',
        {},
        retryConfig
      );

      expect(result).toBe(mockResponse);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    test('retries on 500 and succeeds on third attempt', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          text: () => Promise.resolve('Error'),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          text: () => Promise.resolve('Error'),
        })
        .mockResolvedValueOnce({ ok: true, status: 200 });

      const promise = fetchWithRetry('https://example.com', {}, retryConfig);

      await jest.advanceTimersByTimeAsync(1_000);
      await jest.advanceTimersByTimeAsync(2_000);

      const result = await promise;
      expect(result.ok).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    test('does not retry on 401', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 401,
        text: () => Promise.resolve('Unauthorized'),
      });

      await expect(
        fetchWithRetry('https://example.com', {}, retryConfig)
      ).rejects.toThrow('Server error: 401 - Unauthorized');

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    test('does not retry on 400', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 400,
        text: () => Promise.resolve('Bad Request'),
      });

      await expect(
        fetchWithRetry('https://example.com', {}, retryConfig)
      ).rejects.toThrow('Server error: 400 - Bad Request');

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    test('retries on network error and succeeds', async () => {
      mockFetch
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({ ok: true, status: 200 });

      const promise = fetchWithRetry('https://example.com', {}, retryConfig);

      await jest.advanceTimersByTimeAsync(1_000);

      const result = await promise;
      expect(result.ok).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    test('throws after all retries exhausted', async () => {
      mockFetch.mockRejectedValue(new Error('Network error'));

      const promise = fetchWithRetry('https://example.com', {}, retryConfig);
      const assertion = expect(promise).rejects.toThrow('Network error');

      await jest.advanceTimersByTimeAsync(1_000);
      await jest.advanceTimersByTimeAsync(2_000);

      await assertion;
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    test('retries a timeout by default', async () => {
      mockFetch
        .mockImplementationOnce(hangUntilAborted)
        .mockResolvedValueOnce({ ok: true, status: 200 });

      const promise = fetchWithRetry('https://example.com', {}, retryConfig);

      await jest.advanceTimersByTimeAsync(30_000);
      await jest.advanceTimersByTimeAsync(1_000);

      const result = await promise;
      expect(result.ok).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    test('throws the first timeout when retryOnTimeout is false', async () => {
      mockFetch.mockImplementation(hangUntilAborted);

      const promise = fetchWithRetry(
        'https://example.com',
        {},
        { ...retryConfig, retryOnTimeout: false }
      );
      const assertion = expect(promise).rejects.toBeInstanceOf(TimeoutError);

      await jest.advanceTimersByTimeAsync(30_000);

      await assertion;
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    test('still retries network errors when retryOnTimeout is false', async () => {
      mockFetch
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({ ok: true, status: 200 });

      const promise = fetchWithRetry(
        'https://example.com',
        {},
        { ...retryConfig, retryOnTimeout: false }
      );

      await jest.advanceTimersByTimeAsync(1_000);

      const result = await promise;
      expect(result.ok).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    const gatewayTimeout = {
      ok: false,
      status: 504,
      text: () => Promise.resolve('504 Gateway Time-out'),
    };

    test('retries a 504 by default', async () => {
      mockFetch
        .mockResolvedValueOnce(gatewayTimeout)
        .mockResolvedValueOnce({ ok: true, status: 200 });

      const promise = fetchWithRetry('https://example.com', {}, retryConfig);

      await jest.advanceTimersByTimeAsync(1_000);

      const result = await promise;
      expect(result.ok).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    test('throws the first 504 when retryOnTimeout is false', async () => {
      mockFetch.mockResolvedValue(gatewayTimeout);

      await expect(
        fetchWithRetry(
          'https://example.com',
          {},
          { ...retryConfig, retryOnTimeout: false }
        )
      ).rejects.toThrow('Server error: 504 - 504 Gateway Time-out');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    test('still retries other 5xx when retryOnTimeout is false', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 502,
          text: () => Promise.resolve('Bad Gateway'),
        })
        .mockResolvedValueOnce({ ok: true, status: 200 });

      const promise = fetchWithRetry(
        'https://example.com',
        {},
        { ...retryConfig, retryOnTimeout: false }
      );

      await jest.advanceTimersByTimeAsync(1_000);

      const result = await promise;
      expect(result.ok).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    test('calls notifySessionExpired on 401 with session auth', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 401,
        text: () => Promise.resolve('Unauthorized'),
      });

      const sessionConfig: ServerConfig = {
        id: 'session-server',
        url: 'https://example.com',
        apiKey: '',
        authType: 'session',
        sessionToken: 'tok',
      };

      await expect(
        fetchWithRetry(
          'https://example.com',
          {},
          {
            ...retryConfig,
            serverConfig: sessionConfig,
          }
        )
      ).rejects.toThrow('Server error: 401');

      expect(mockNotifySessionExpired).toHaveBeenCalledWith('session-server');
    });

    test('uses exponential backoff between retries', async () => {
      mockFetch.mockRejectedValue(new Error('fail'));

      const promise = fetchWithRetry(
        'https://example.com',
        {},
        {
          timeoutMs: 30_000,
          maxRetries: 3,
          baseDelayMs: 1_000,
        }
      );
      const assertion = expect(promise).rejects.toThrow('fail');

      // After first failure, sleep(1000) is pending
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Advance 999ms — sleep hasn't resolved yet
      await jest.advanceTimersByTimeAsync(999);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Advance 1ms more — sleep(1000) resolves, second attempt happens
      await jest.advanceTimersByTimeAsync(1);
      expect(mockFetch).toHaveBeenCalledTimes(2);

      // Advance 2000ms — sleep(2000) resolves, third attempt happens
      await jest.advanceTimersByTimeAsync(2_000);
      expect(mockFetch).toHaveBeenCalledTimes(3);

      await assertion;
    });
  });

  describe('syncHealthData', () => {
    const syncHealthData = async (data: HealthDataPayload) => {
      const serverConfig = (await getActiveServerConfig())!;
      return upload(data, {
        serverConfig,
        current: () => true,
        check: () => {},
        key: (name) => name,
      });
    };
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key-12345',
    };

    const testData: HealthDataPayload = [
      { type: 'steps', date: '2024-06-15', value: 10000 },
      { type: 'calories', date: '2024-06-15', value: 2500 },
    ];

    test('uses the verified credentials and stops between chunks if the login changes', async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        ...testConfig,
        apiKey: 'replacement',
      });
      let active = true;
      mockFetch.mockImplementation(async () => {
        active = false;
        return { ok: true, json: async () => ({ success: true }) };
      });
      const rows = Array(CHUNK_SIZE + 1).fill(testData[0]);
      await expect(
        upload(rows, {
          serverConfig: testConfig,
          key: (name) => name,
          current: () => active,
          check: () => {
            if (!active) throw new Error('changed');
          },
        })
      ).rejects.toThrow('changed');
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/health-data',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer test-api-key-12345',
          }),
        })
      );
    });

    test('throws error when no server config exists', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);

      await expect(syncHealthData(testData)).rejects.toThrow(
        'Server configuration not found.'
      );
    });

    test('sends POST request to /api/health-data with correct headers', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      });

      await syncHealthData(testData);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/health-data',
        expect.objectContaining({
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Workout-Model-Version': '3',
            Authorization: 'Bearer test-api-key-12345',
          },
        })
      );
    });

    // Version 3 keeps 2's seconds-based set durations and adds the optional
    // telemetry fields; the header must be on every chunk, not just the first.
    test('declares the workout model version on every chunk', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      });

      const data = Array.from({ length: CHUNK_SIZE + 1 }, (_, i) => ({
        type: 'steps',
        date: '2024-01-01',
        value: i,
      }));

      await syncHealthData(data);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      for (const call of mockFetch.mock.calls) {
        expect(call[1].headers).toEqual(
          expect.objectContaining({ 'X-Workout-Model-Version': '3' })
        );
      }
    });

    test('ensures timezone bootstrap before syncing health data', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      });

      await syncHealthData(testData);

      expect(mockEnsureTimezoneBootstrapped).toHaveBeenCalledTimes(1);
      expect(mockEnsureTimezoneBootstrapped).toHaveBeenCalledWith({
        throwOnFailure: true,
      });
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    test('removes trailing slash from URL before making request', async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        ...testConfig,
        url: 'https://example.com/',
      });
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      });

      await syncHealthData(testData);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/health-data',
        expect.anything()
      );
    });

    test('includes Bearer token in Authorization header', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      });

      await syncHealthData(testData);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer test-api-key-12345',
          }),
        })
      );
    });

    test('sends data as JSON body', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true }),
      });

      await syncHealthData(testData);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          body: JSON.stringify(testData),
        })
      );
    });

    test('does not send request when called with no data', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);

      await syncHealthData([]);

      expect(mockEnsureTimezoneBootstrapped).not.toHaveBeenCalled();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    test('does not send health data when timezone bootstrap fails', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockEnsureTimezoneBootstrapped.mockRejectedValueOnce(
        new Error('Timezone bootstrap failed')
      );

      await expect(syncHealthData(testData)).rejects.toThrow(
        'Timezone bootstrap failed'
      );

      expect(mockFetch).not.toHaveBeenCalled();
    });

    test('returns sync summary on success', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true, count: 2 }),
      });

      const result = await syncHealthData(testData);

      expect(result).toEqual({ recordsSent: 2, recordErrors: [] });
    });

    test('throws error on non-OK 4xx response without retry', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 401,
        text: () => Promise.resolve('Unauthorized'),
      });

      await expect(syncHealthData(testData)).rejects.toThrow();
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    test('includes status and error text in thrown error message', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 500,
        text: () => Promise.resolve('Internal Server Error'),
      });

      const promise = syncHealthData(testData);
      const assertion = expect(promise).rejects.toThrow(
        'Server error: 500 - Internal Server Error'
      );

      // 500 is retryable — advance past retry delays
      await jest.advanceTimersByTimeAsync(1_000);
      await jest.advanceTimersByTimeAsync(2_000);

      await assertion;
    });

    test('rethrows on network failure', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockRejectedValue(new Error('Network request failed'));

      const promise = syncHealthData(testData);
      const assertion = expect(promise).rejects.toThrow(
        'Network request failed'
      );

      // Network errors are retryable — advance past retry delays
      await jest.advanceTimersByTimeAsync(1_000);
      await jest.advanceTimersByTimeAsync(2_000);

      await assertion;
    });

    describe('HTTPS enforcement', () => {
      const originalDev = (global as any).__DEV__;

      afterEach(() => {
        (global as any).__DEV__ = originalDev;
      });

      test('rejects HTTP URLs in production', async () => {
        (global as any).__DEV__ = false;
        mockGetActiveServerConfig.mockResolvedValue({
          ...testConfig,
          url: 'http://example.com',
        });

        await expect(syncHealthData(testData)).rejects.toThrow(
          'HTTPS is required'
        );

        expect(mockFetch).not.toHaveBeenCalled();
      });

      test('rejects HTTP URLs regardless of casing in production', async () => {
        (global as any).__DEV__ = false;
        mockGetActiveServerConfig.mockResolvedValue({
          ...testConfig,
          url: 'HTTP://EXAMPLE.COM',
        });

        await expect(syncHealthData(testData)).rejects.toThrow(
          'HTTPS is required'
        );

        expect(mockFetch).not.toHaveBeenCalled();
      });

      test('allows HTTP URLs in development mode', async () => {
        (global as any).__DEV__ = true;
        mockGetActiveServerConfig.mockResolvedValue({
          ...testConfig,
          url: 'http://localhost:3000',
        });
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const result = await syncHealthData(testData);

        expect(result).toEqual({ recordsSent: 2, recordErrors: [] });
        expect(mockFetch).toHaveBeenCalled();
      });

      test('allows HTTPS URLs in production', async () => {
        (global as any).__DEV__ = false;
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const result = await syncHealthData(testData);

        expect(result).toEqual({ recordsSent: 2, recordErrors: [] });
        expect(mockFetch).toHaveBeenCalled();
      });
    });

    describe('timeout splitting', () => {
      const ok = () =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

      // Server that cannot finish more than `maxRecords` records in time.
      const slowServer =
        (maxRecords: number) => (url: string, options?: RequestInit) =>
          JSON.parse(String(options?.body)).length > maxRecords
            ? hangUntilAborted(url, options)
            : ok();

      // Advances fake time until the promise settles (timeouts plus backoff).
      const settle = async <T>(promise: Promise<T>) => {
        const outcome = promise.then(
          (value) => ({ value }),
          (error: unknown) => ({ error })
        );
        let done = false;
        void outcome.then(() => {
          done = true;
        });
        for (let i = 0; i < 50 && !done; i++) {
          await jest.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS);
        }
        return outcome;
      };

      const sentBodies = () =>
        mockFetch.mock.calls.map(
          ([, options]) =>
            JSON.parse(options.body) as { type: string; value: number }[]
        );

      test('splits a timed-out simple chunk in half instead of resending it', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockImplementation(slowServer(CHUNK_SIZE / 2));

        const data = Array.from({ length: CHUNK_SIZE }, (_, i) => ({
          type: 'steps',
          date: '2024-01-01',
          value: i,
        }));

        const outcome = await settle(syncHealthData(data));

        expect(outcome).toEqual({
          value: { recordsSent: CHUNK_SIZE, recordErrors: [] },
        });
        expect(sentBodies().map((body) => body.length)).toEqual([
          CHUNK_SIZE,
          CHUNK_SIZE / 2,
          CHUNK_SIZE / 2,
        ]);
      });

      test('keeps halving until the chunks fit, sending every record once in order', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        const fits = CHUNK_SIZE / 4;
        mockFetch.mockImplementation(slowServer(fits));

        const data = Array.from({ length: CHUNK_SIZE }, (_, i) => ({
          type: 'steps',
          date: '2024-01-01',
          value: i,
        }));

        const outcome = await settle(syncHealthData(data));

        expect(outcome).toEqual({
          value: { recordsSent: CHUNK_SIZE, recordErrors: [] },
        });
        const accepted = sentBodies().filter((body) => body.length <= fits);
        expect(accepted.flat().map((record) => record.value)).toEqual(
          data.map((record) => record.value)
        );
      });

      test('splits a chunk a proxy answers with 504, as most proxies stop waiting at 60 s', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockImplementation((_url: string, options?: RequestInit) =>
          JSON.parse(String(options?.body)).length > CHUNK_SIZE / 2
            ? Promise.resolve({
                ok: false,
                status: 504,
                text: () => Promise.resolve('504 Gateway Time-out'),
              })
            : ok()
        );

        const data = Array.from({ length: CHUNK_SIZE }, (_, i) => ({
          type: 'steps',
          date: '2024-01-01',
          value: i,
        }));

        const outcome = await settle(syncHealthData(data));

        expect(outcome).toEqual({
          value: { recordsSent: CHUNK_SIZE, recordErrors: [] },
        });
        expect(sentBodies().map((body) => body.length)).toEqual([
          CHUNK_SIZE,
          CHUNK_SIZE / 2,
          CHUNK_SIZE / 2,
        ]);
      });

      test('splits a timed-out sleep chunk too', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockImplementation(slowServer(SESSION_CHUNK_SIZE / 2));

        const data = Array.from({ length: SESSION_CHUNK_SIZE }, (_, i) => ({
          type: 'SleepSession',
          date: '2024-01-01',
          value: i,
        })) as HealthDataPayload;

        const outcome = await settle(syncHealthData(data));

        expect(outcome).toEqual({
          value: { recordsSent: SESSION_CHUNK_SIZE, recordErrors: [] },
        });
        expect(sentBodies().map((body) => body.length)).toEqual([
          SESSION_CHUNK_SIZE,
          SESSION_CHUNK_SIZE / 2,
          SESSION_CHUNK_SIZE / 2,
        ]);
      });

      test('never splits an exercise/workout chunk; retries it whole', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockImplementation(hangUntilAborted);

        const data = Array.from({ length: 4 }, (_, i) => ({
          type: 'ExerciseSession',
          date: '2024-01-01',
          value: i,
          source: 'healthkit',
        })) as HealthDataPayload;

        const outcome = await settle(syncHealthData(data));

        expect(outcome).toEqual({ error: expect.any(TimeoutError) });
        expect(sentBodies().map((body) => body.length)).toEqual([4, 4, 4]);
      });

      test('retries a single record that times out rather than splitting forever', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockImplementation(hangUntilAborted);

        const outcome = await settle(
          syncHealthData([{ type: 'steps', date: '2024-01-01', value: 1 }])
        );

        expect(outcome).toEqual({ error: expect.any(TimeoutError) });
        expect(mockFetch).toHaveBeenCalledTimes(3);
      });

      test('reports partial progress when a split piece fails for another reason', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        let call = 0;
        mockFetch.mockImplementation((url: string, options?: RequestInit) => {
          call += 1;
          if (call === 1) return hangUntilAborted(url, options);
          if (call === 2) return ok();
          return Promise.resolve({
            ok: false,
            status: 500,
            text: () => Promise.resolve('Overloaded'),
          });
        });

        const data = Array.from({ length: CHUNK_SIZE }, (_, i) => ({
          type: 'steps',
          date: '2024-01-01',
          value: i,
        }));

        const outcome = await settle(syncHealthData(data));

        expect(outcome).toEqual({ error: expect.any(Error) });
        expect((outcome as { error: Error }).error.message).toContain(
          `Sync partially completed: ${CHUNK_SIZE / 2} of ${CHUNK_SIZE} records sent. Failed on chunk 2/2`
        );
      });
    });

    describe('per-record error contract', () => {
      // Poison-pill regression: a partial-failure 200 must resolve (so the
      // cursor advances) with the rejections carried in the summary.
      test('resolves with record errors when server reports partial failure', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        const rejected = {
          error: 'Invalid value for step. Must be an integer.',
          entry: { type: 'steps', value: 'bad' },
        };
        mockFetch.mockResolvedValue({
          ok: true,
          json: () =>
            Promise.resolve({
              message: 'Some health data entries could not be processed.',
              processed: [{ type: 'calories', status: 'success', data: {} }],
              errors: [rejected],
              skipped: [],
            }),
        });

        const result = await syncHealthData(testData);

        expect(result).toEqual({ recordsSent: 2, recordErrors: [rejected] });
      });

      test('resolves clean when response has no errors field (old server)', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () =>
            Promise.resolve({
              message: 'All health data successfully processed.',
              processed: [{ type: 'steps', status: 'success', data: {} }],
            }),
        });

        const result = await syncHealthData(testData);

        expect(result).toEqual({ recordsSent: 2, recordErrors: [] });
      });

      test('excludes skipped records from recordErrors and the all-failed guard', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () =>
            Promise.resolve({
              message: 'All health data successfully processed.',
              processed: [],
              errors: [],
              skipped: [
                { reason: 'Nutrition record without source_id', entry: {} },
              ],
            }),
        });

        const result = await syncHealthData(testData);

        expect(result).toEqual({ recordsSent: 2, recordErrors: [] });
      });

      test('throws when a chunk is rejected in full by the server', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () =>
            Promise.resolve({
              message: 'Some health data entries could not be processed.',
              processed: [],
              errors: [
                { error: 'bad record', entry: {} },
                { error: 'bad record', entry: {} },
              ],
              skipped: [],
            }),
        });

        await expect(syncHealthData(testData)).rejects.toThrow(
          'rejected in full by server'
        );
      });

      test('treats legacy 400 with processed records as partial success', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        const legacyBody = JSON.stringify({
          message: 'Some health data entries could not be processed.',
          processed: [{ type: 'steps', status: 'success', data: {} }],
          errors: [
            { error: 'Invalid value for step.', entry: { type: 'steps' } },
          ],
        });
        mockFetch.mockResolvedValue({
          ok: false,
          status: 400,
          text: () => Promise.resolve(legacyBody),
        });

        const result = await syncHealthData(testData);

        expect(result).toEqual({
          recordsSent: 2,
          recordErrors: [
            { error: 'Invalid value for step.', entry: { type: 'steps' } },
          ],
        });
      });

      test('throws on legacy 400 when no records were processed', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        const legacyBody = JSON.stringify({
          message: 'Some health data entries could not be processed.',
          processed: [],
          errors: [{ error: 'Invalid value for step.', entry: {} }],
        });
        mockFetch.mockResolvedValue({
          ok: false,
          status: 400,
          text: () => Promise.resolve(legacyBody),
        });

        await expect(syncHealthData(testData)).rejects.toThrow(
          'Server error: 400'
        );
      });

      test('throws on 400 with malformed-body error shape', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: false,
          status: 400,
          text: () =>
            Promise.resolve(
              JSON.stringify({ error: 'Invalid request body format.' })
            ),
        });

        await expect(syncHealthData(testData)).rejects.toThrow(
          'Server error: 400'
        );
      });

      test('aggregates record errors across multiple chunks', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        const firstError = { error: 'bad record in chunk 1', entry: { i: 1 } };
        const secondError = { error: 'bad record in chunk 2', entry: { i: 2 } };
        mockFetch
          .mockResolvedValueOnce({
            ok: true,
            json: () =>
              Promise.resolve({
                processed: [{ type: 'steps', status: 'success', data: {} }],
                errors: [firstError],
                skipped: [],
              }),
          })
          .mockResolvedValueOnce({
            ok: true,
            json: () =>
              Promise.resolve({
                processed: [{ type: 'steps', status: 'success', data: {} }],
                errors: [secondError],
                skipped: [],
              }),
          });

        const totalRecords = CHUNK_SIZE + 100;
        const data = Array.from({ length: totalRecords }, (_, i) => ({
          type: 'steps',
          date: '2024-01-01',
          value: i,
        }));

        const result = await syncHealthData(data);

        expect(mockFetch).toHaveBeenCalledTimes(2);
        expect(result).toEqual({
          recordsSent: totalRecords,
          recordErrors: [firstError, secondError],
        });
      });
    });

    describe('JSON value budget (#4789)', () => {
      const ok = {
        ok: true,
        status: 200,
        json: () => Promise.resolve({ processed: [{}], errors: [] }),
      };
      // A new server each time, so no test sees another's answer.
      let serverNumber = 0;
      const useServer = (capabilities: unknown) => {
        serverNumber += 1;
        mockGetActiveServerConfig.mockResolvedValue({
          ...testConfig,
          id: `budget-${serverNumber}`,
        });
        mockFetch.mockImplementation((url: string) =>
          Promise.resolve(
            url.endsWith('/capabilities') ? capabilities : { ...ok }
          )
        );
      };
      const newServer = {
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({ recordTypes: [], features: ['packedSeries'] }),
      };
      const uploads = () =>
        mockFetch.mock.calls
          .filter(([url]) => !String(url).endsWith('/capabilities'))
          .map(([, init]) => JSON.parse(init.body) as HealthDataPayload);
      const at = (day: number, second: number) =>
        new Date(Date.UTC(2026, 0, day, 15, 0, second)).toISOString();
      const longRun = (day: number) => ({
        type: 'ExerciseSession',
        source: 'HealthKit',
        source_id: `run-${day}`,
        date: at(day, 0).slice(0, 10),
        timestamp: at(day, 0),
        gps_points: Array.from({ length: 2000 }, (_, i) => ({
          t: at(day, i * 5),
          lat: 51.5 + i / 1e5,
          lon: -0.12 - i / 1e5,
          alt: 30.5,
          speed: 3.1,
          hr: 150,
          cad: 170,
          power: 250,
          gct: 240,
          vo: 81.2,
          stride: 110,
          dist: i * 15,
          hacc: 3,
          vacc: 2,
          course: 90,
        })),
        hr_samples: Array.from({ length: 1200 }, (_, i) => ({
          t: at(day, i * 8),
          bpm: 150,
        })),
        raw_data: { uuid: `run-${day}` },
      });

      test('stops before the workout POST if the profile changes during the capability check', async () => {
        let active = true;
        mockFetch.mockImplementationOnce(async () => {
          await Promise.resolve();
          active = false;
          return newServer;
        });

        await expect(
          upload([longRun(1)], {
            serverConfig: { ...testConfig, id: 'switch-during-check' },
            key: (name) => name,
            importKey: (name) => name,
            current: () => active,
            check: () => {
              if (!active) throw new Error('changed');
            },
          })
        ).rejects.toThrow('changed');
        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(uploads()).toEqual([]);
      });

      test('sends long GPS workouts under the usual firewall limit', async () => {
        useServer(newServer);
        const runs = [longRun(1), longRun(2)];
        expect(countJsonValues(runs[0])).toBeGreaterThan(30_000);

        await syncHealthData(runs);

        for (const body of uploads()) {
          expect(countJsonValues(body)).toBeLessThan(1000);
        }
        expect(uploads().flat().map(unpackWorkoutSeries)).toEqual(runs);
      });

      test.each([
        ['an older server', { ok: false, status: 404 }],
        ['a server without the feature', { ...ok }],
        ['a failed check', { ok: false, status: 502 }],
      ])('sends plain lists to %s', async (_name, capabilities) => {
        useServer(capabilities);
        const run = longRun(1);
        await syncHealthData([run]);
        expect(uploads()).toEqual([[run]]);
      });

      test('packs as soon as the server has been updated', async () => {
        useServer({ ok: false, status: 404 });
        await syncHealthData([longRun(1)]);
        expect(uploads().flat()[0]).toHaveProperty('gps_points');

        mockFetch.mockClear();
        mockFetch.mockImplementation((url: string) =>
          Promise.resolve(url.endsWith('/capabilities') ? newServer : ok)
        );
        await syncHealthData([longRun(1)]);
        expect(uploads().flat()[0]).toHaveProperty('gps_points_packed');
      });

      const summaryRuns = Array.from({ length: 28 }, (_, i) => ({
        type: 'ExerciseSession',
        source: 'HealthKit',
        source_id: `run, ${i}`,
        date: at(i + 1, 0).slice(0, 10),
        timestamp: at(i + 1, 0),
        telemetry: Object.fromEntries(
          Array.from({ length: 40 }, (_v, k) => [`k${k}`, k])
        ),
      })) as unknown as HealthDataPayload;

      test('names the workouts of the other requests when it splits by day', async () => {
        useServer(newServer);
        await syncHealthData(summaryRuns);

        const sent = uploads();
        expect(sent.length).toBeGreaterThan(1);
        const all = summaryRuns.map((run) => run.source_id);
        for (const body of sent) {
          expect(countJsonValues(body)).toBeLessThan(1000);
          const own = body.map((run) => run.source_id);
          const others = unpackSourceIds(
            (body[0] as unknown as Record<string, unknown>)[
              OTHER_SOURCE_IDS_FIELD
            ]
          );
          expect([...own, ...others].sort()).toEqual([...all].sort());
        }
      });

      test('splits a day of many blood pressure readings between readings', async () => {
        useServer(newServer);
        const readings = Array.from({ length: 84 }, (_, i) =>
          ['systolic', 'diastolic'].map((half) => ({
            type: `blood_pressure_${half}`,
            source: 'HealthKit',
            value: 120,
            unit: 'mmHg',
            date: at(1, 0).slice(0, 10),
            timestamp: at(1, i),
          }))
        ).flat() as unknown as HealthDataPayload;

        await syncHealthData(readings);

        const sent = uploads();
        expect(sent.length).toBeGreaterThan(1);
        for (const body of sent) {
          expect(countJsonValues(body)).toBeLessThan(1000);
          const halves = new Map<string, number>();
          for (const record of body) {
            const instant = String(record.timestamp);
            halves.set(instant, (halves.get(instant) ?? 0) + 1);
          }
          expect([...halves.values()].every((n) => n === 2)).toBe(true);
        }
        expect(sent.flat()).toHaveLength(readings.length);
      });

      test('does not split by values for a server that cannot be told', async () => {
        useServer({ ok: false, status: 404 });
        await syncHealthData(summaryRuns);
        expect(uploads()).toEqual([summaryRuns]);
      });

      test('asks again after a failed check', async () => {
        useServer({ ok: false, status: 502 });
        await syncHealthData([longRun(1)]);
        mockFetch.mockClear();
        mockFetch.mockImplementation((url: string) =>
          Promise.resolve(url.endsWith('/capabilities') ? newServer : ok)
        );
        await syncHealthData([longRun(1)]);
        expect(uploads()[0][0]).toHaveProperty('gps_points_packed');
      });

      test('keeps measurement batches within the budget, in order', async () => {
        useServer(newServer);
        const data = Array.from({ length: 1000 }, (_, i) => ({
          type: 'heart_rate',
          source: 'HealthKit',
          date: '2026-01-01',
          timestamp: at(1, i),
          unit: 'bpm',
          value: i,
        }));
        await syncHealthData(data);
        for (const body of uploads()) {
          expect(countJsonValues(body)).toBeLessThanOrEqual(900);
        }
        expect(uploads().flat()).toEqual(data);
      });

      test('keeps body water with the weight of its day', async () => {
        useServer(newServer);
        const day = (type: string) =>
          Array.from({ length: 300 }, (_, i) => ({
            type,
            source: 'Health Connect',
            date: at(1, i * 86400).slice(0, 10),
            timestamp: at(1, i * 86400),
            value: i + 1,
          }));
        await syncHealthData([...day('body_water_mass'), ...day('weight')]);
        expect(uploads().length).toBeGreaterThan(1);
        for (const body of uploads()) {
          const days = (type: string) =>
            body.filter((r) => r.type === type).map((r) => r.date);
          expect(days('body_water_mass')).toEqual(days('weight'));
        }
      });

      test('says so when a firewall refuses the upload', async () => {
        useServer(newServer);
        mockFetch.mockResolvedValue({
          ok: false,
          status: 403,
          text: () => Promise.resolve('<html>CrowdSec</html>'),
        });
        await expect(
          syncHealthData([{ type: 'steps', date: '2026-01-01', value: 1 }])
        ).rejects.toThrow(/firewall in front of the server/);
        expect(uploads()).toHaveLength(1);
      });
    });

    describe('chunking', () => {
      test('sends single request for payload within chunk size', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const data = Array.from({ length: CHUNK_SIZE }, (_, i) => ({
          type: 'steps',
          date: '2024-01-01',
          value: i,
        }));

        await syncHealthData(data);

        expect(mockFetch).toHaveBeenCalledTimes(1);
      });

      test('splits large payload into multiple chunks', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const data = Array.from({ length: CHUNK_SIZE + 100 }, (_, i) => ({
          type: 'steps',
          date: '2024-01-01',
          value: i,
        }));

        await syncHealthData(data);

        expect(mockFetch).toHaveBeenCalledTimes(2);

        const firstBody = JSON.parse(mockFetch.mock.calls[0][1].body);
        expect(firstBody).toHaveLength(CHUNK_SIZE);

        const secondBody = JSON.parse(mockFetch.mock.calls[1][1].body);
        expect(secondBody).toHaveLength(100);
      });

      test('separates exercise/workout, sleep, and simple records into distinct chunks', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const data = [
          {
            type: 'SleepSession',
            date: '2024-01-01',
            value: 1,
            source: 'healthkit',
          },
          { type: 'steps', date: '2024-01-01', value: 100 },
          {
            type: 'ExerciseSession',
            date: '2024-01-02',
            value: 2,
            source: 'healthkit',
          },
          { type: 'calories', date: '2024-01-01', value: 200 },
          {
            type: 'Workout',
            date: '2024-01-03',
            value: 3,
            source: 'healthkit',
          },
        ] as HealthDataPayload;

        await syncHealthData(data);

        // Three chunks: exercise/workout (per source), sleep, simple
        expect(mockFetch).toHaveBeenCalledTimes(3);

        const bodies = mockFetch.mock.calls.map((c) => JSON.parse(c[1].body));

        // Range-delete chunk first: exercise + workout for the source, together.
        expect(bodies[0].map((r: any) => r.type)).toEqual([
          'ExerciseSession',
          'Workout',
        ]);
        // Sleep is split out from exercise/workout.
        expect(bodies[1].map((r: any) => r.type)).toEqual(['SleepSession']);
        // Simple records last.
        expect(bodies[2].map((r: any) => r.type)).toEqual([
          'steps',
          'calories',
        ]);
      });

      test('separates exercise/workout by source but pools sleep across sources', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const data = [
          {
            type: 'ExerciseSession',
            date: '2024-01-01',
            value: 1,
            source: 'healthkit',
          },
          { type: 'Workout', date: '2024-01-01', value: 2, source: 'garmin' },
          {
            type: 'SleepSession',
            date: '2024-01-01',
            value: 3,
            source: 'healthkit',
          },
          {
            type: 'SleepSession',
            date: '2024-01-02',
            value: 4,
            source: 'garmin',
          },
        ] as HealthDataPayload;

        await syncHealthData(data);

        // 2 range-delete chunks (one per source) + 1 pooled sleep chunk
        expect(mockFetch).toHaveBeenCalledTimes(3);

        const bodies = mockFetch.mock.calls.map((c) => JSON.parse(c[1].body));

        // Each exercise/workout source isolated in its own chunk.
        expect(bodies[0]).toHaveLength(1);
        expect(bodies[0][0].source).toBe('healthkit');
        expect(bodies[1]).toHaveLength(1);
        expect(bodies[1][0].source).toBe('garmin');

        // Sleep from both sources shares a single chunk (no per-source constraint).
        expect(bodies[2].map((r: any) => r.type)).toEqual([
          'SleepSession',
          'SleepSession',
        ]);
        expect(bodies[2].map((r: any) => r.source)).toEqual([
          'healthkit',
          'garmin',
        ]);
      });

      test('splits sleep sessions into multiple chunks by SESSION_CHUNK_SIZE', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const overflow = 10;
        const data = Array.from(
          { length: SESSION_CHUNK_SIZE + overflow },
          (_, i) => ({
            type: 'SleepSession',
            date: `2024-01-${String((i % 28) + 1).padStart(2, '0')}`,
            value: i,
            source: 'healthkit',
          })
        ) as HealthDataPayload;

        await syncHealthData(data);

        expect(mockFetch).toHaveBeenCalledTimes(2);
        expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toHaveLength(
          SESSION_CHUNK_SIZE
        );
        expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toHaveLength(
          overflow
        );
      });

      test('never splits one day of a source, even past every limit', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        // Must still be a single request, because the server range-deletes the
        // source's day before inserting.
        const data = Array.from({ length: CHUNK_SIZE + 500 }, (_, i) => ({
          type: 'ExerciseSession',
          date: '2024-01-01',
          value: i,
          source: 'healthkit',
        })) as HealthDataPayload;

        await syncHealthData(data);

        const uploads = mockFetch.mock.calls.filter(
          ([url]) => !String(url).endsWith('/capabilities')
        );
        expect(uploads).toHaveLength(1);
        const body = JSON.parse(uploads[0][1].body);
        expect(body).toHaveLength(CHUNK_SIZE + 500);
      });

      test('splits an oversized workout group at whole-day boundaries', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        // 30 telemetry-sized days from one source: two workouts per day, each
        // ~150KB, so the group (~9MB) must split — but never within a day,
        // because the server's pre-cleanup range-deletes whole days per
        // request and a same-day split would let one chunk wipe the other's
        // inserts.
        const filler = 'x'.repeat(150 * 1024);
        const data = Array.from({ length: 60 }, (_, i) => ({
          type: 'ExerciseSession',
          date: `2024-01-${String(Math.floor(i / 2) + 1).padStart(2, '0')}`,
          raw_data: filler,
          value: i,
          source: 'healthkit',
        })) as HealthDataPayload;

        await syncHealthData(data);

        expect(mockFetch.mock.calls.length).toBeGreaterThan(1);

        const daysPerChunk: string[][] = mockFetch.mock.calls.map((call) => {
          const body = JSON.parse(call[1].body) as { date: string }[];
          return [...new Set(body.map((record) => record.date))].sort();
        });

        // Every day appears in exactly one chunk, and each chunk covers a
        // contiguous run of days — chunks' server-side range deletes must not
        // overlap another chunk's days.
        const seen = new Set<string>();
        for (const days of daysPerChunk) {
          for (const day of days) {
            expect(seen.has(day)).toBe(false);
            seen.add(day);
          }
        }
        expect(seen.size).toBe(30);
        const flat = daysPerChunk.flat();
        expect(flat).toEqual([...flat].sort());

        // Both workouts of a day travel together.
        for (const call of mockFetch.mock.calls) {
          const body = JSON.parse(call[1].body) as { date: string }[];
          const counts = new Map<string, number>();
          for (const record of body) {
            counts.set(record.date, (counts.get(record.date) ?? 0) + 1);
          }
          for (const count of counts.values()) {
            expect(count).toBe(2);
          }
        }
      });

      // The server resolves a workout's day from `timestamp` in the record's
      // own timezone/offset, ignoring the client-stamped `date`. Chunk
      // boundaries must follow that rule: a split keyed on `date` can put two
      // records the server resolves to the same day into different chunks,
      // letting the later chunk's range delete wipe the earlier one's inserts.
      test('groups oversized workout chunks by the UTC-offset-resolved day, not the date field', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const filler = 'x'.repeat(1200 * 1024);
        // All UTC-8: lateJan15 starts Jan 15 21:00 local but its UTC instant —
        // and the device-local `date` a transformer in a UTC device zone would
        // stamp — is already Jan 16.
        const lateJan15 = {
          type: 'ExerciseSession',
          source: 'healthconnect',
          date: '2024-01-16',
          timestamp: '2024-01-16T05:00:00Z',
          record_utc_offset_minutes: -480,
          raw_data: filler,
          value: 1,
        };
        const middayJan15 = {
          type: 'ExerciseSession',
          source: 'healthconnect',
          date: '2024-01-15',
          timestamp: '2024-01-15T22:00:00Z',
          record_utc_offset_minutes: -480,
          raw_data: filler,
          value: 2,
        };
        const jan16 = {
          type: 'ExerciseSession',
          source: 'healthconnect',
          date: '2024-01-17',
          timestamp: '2024-01-17T01:00:00Z',
          record_utc_offset_minutes: -480,
          raw_data: filler,
          value: 3,
        };
        const data = [lateJan15, middayJan15, jan16] as HealthDataPayload;

        await syncHealthData(data);

        expect(mockFetch.mock.calls.length).toBe(2);
        const chunkFor = (value: number): number =>
          mockFetch.mock.calls.findIndex((call) =>
            (JSON.parse(call[1].body) as { value: number }[]).some(
              (record) => record.value === value
            )
          );

        // Both Jan-15 (UTC-8) workouts travel together; Jan 16 ships alone.
        expect(chunkFor(1)).toBe(chunkFor(2));
        expect(chunkFor(3)).not.toBe(chunkFor(1));
      });

      test('groups oversized workout chunks by the record_timezone-resolved day', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const filler = 'x'.repeat(1200 * 1024);
        const lateJan15 = {
          type: 'ExerciseSession',
          source: 'healthkit',
          date: '2024-01-16',
          timestamp: '2024-01-16T05:00:00Z',
          record_timezone: 'America/Los_Angeles',
          raw_data: filler,
          value: 1,
        };
        const middayJan15 = {
          type: 'ExerciseSession',
          source: 'healthkit',
          date: '2024-01-15',
          timestamp: '2024-01-15T22:00:00Z',
          record_timezone: 'America/Los_Angeles',
          raw_data: filler,
          value: 2,
        };
        const jan16 = {
          type: 'ExerciseSession',
          source: 'healthkit',
          date: '2024-01-17',
          timestamp: '2024-01-17T01:00:00Z',
          record_timezone: 'America/Los_Angeles',
          raw_data: filler,
          value: 3,
        };
        const data = [lateJan15, middayJan15, jan16] as HealthDataPayload;

        await syncHealthData(data);

        expect(mockFetch.mock.calls.length).toBe(2);
        const chunkFor = (value: number): number =>
          mockFetch.mock.calls.findIndex((call) =>
            (JSON.parse(call[1].body) as { value: number }[]).some(
              (record) => record.value === value
            )
          );

        expect(chunkFor(1)).toBe(chunkFor(2));
        expect(chunkFor(3)).not.toBe(chunkFor(1));
      });

      test('preserves staged sleep session payloads inside session chunks', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const stageEvents = [
          {
            stage_type: 'deep',
            start_time: '2024-01-15T22:00:00.000Z',
            end_time: '2024-01-15T23:00:00.000Z',
            duration_in_seconds: 3600,
          },
          {
            stage_type: 'awake',
            start_time: '2024-01-15T23:00:00.000Z',
            end_time: '2024-01-15T23:15:00.000Z',
            duration_in_seconds: 900,
          },
        ];
        const data = [
          {
            type: 'SleepSession',
            source: 'Health Connect',
            timestamp: '2024-01-15T22:00:00.000Z',
            entry_date: '2024-01-15',
            bedtime: '2024-01-15T22:00:00.000Z',
            wake_time: '2024-01-16T06:00:00.000Z',
            duration_in_seconds: 28800,
            time_asleep_in_seconds: 27900,
            deep_sleep_seconds: 3600,
            light_sleep_seconds: 22500,
            rem_sleep_seconds: 1800,
            awake_sleep_seconds: 900,
            stage_events: stageEvents,
          },
        ] as HealthDataPayload;

        await syncHealthData(data);

        expect(mockFetch).toHaveBeenCalledTimes(1);
        const body = JSON.parse(mockFetch.mock.calls[0][1].body);
        expect(body[0].type).toBe('SleepSession');
        expect(body[0].source).toBe('Health Connect');
        expect(body[0].stage_events).toEqual(stageEvents);
      });

      test('reports partial success when a chunk fails', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);

        // First chunk succeeds, second chunk always fails with 500
        mockFetch
          .mockResolvedValueOnce({
            ok: true,
            json: () => Promise.resolve({ success: true }),
          })
          .mockResolvedValue({
            ok: false,
            status: 500,
            text: () => Promise.resolve('Overloaded'),
          });

        const totalRecords = CHUNK_SIZE + 100;
        const data = Array.from({ length: totalRecords }, (_, i) => ({
          type: 'steps',
          date: '2024-01-01',
          value: i,
        }));

        const promise = syncHealthData(data);
        // Attach handler before advancing timers to avoid unhandled rejection
        const assertion = promise.catch((e: Error) => e);

        // Advance past retry delays for the failing second chunk
        await jest.advanceTimersByTimeAsync(1_000);
        await jest.advanceTimersByTimeAsync(2_000);

        const error = await assertion;
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(/Sync partially completed/);
        expect((error as Error).message).toContain(
          `${CHUNK_SIZE} of ${totalRecords}`
        );
      });

      test('includes auth headers on every chunk', async () => {
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });

        const data = Array.from({ length: CHUNK_SIZE + 1 }, (_, i) => ({
          type: 'steps',
          date: '2024-01-01',
          value: i,
        }));

        await syncHealthData(data);

        expect(mockFetch).toHaveBeenCalledTimes(2);
        for (const call of mockFetch.mock.calls) {
          expect(call[1].headers).toEqual(
            expect.objectContaining({
              Authorization: 'Bearer test-api-key-12345',
              'Content-Type': 'application/json',
            })
          );
        }
      });
    });
  });

  describe('checkServerConnection', () => {
    const testConfig: ServerConfig = {
      id: 'test-id',
      url: 'https://example.com',
      apiKey: 'test-api-key',
    };

    test('returns false when no server config exists', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);

      const result = await checkServerConnection();

      expect(result).toBe(false);
    });

    test('returns false when config.url is empty', async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        ...testConfig,
        url: '',
      });

      const result = await checkServerConnection();

      expect(result).toBe(false);
    });

    test('sends request with empty Bearer token when apiKey is missing', async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        ...testConfig,
        apiKey: '',
      });
      mockFetch.mockResolvedValue({ ok: true });

      await checkServerConnection();

      expect(mockFetch).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          headers: { Authorization: 'Bearer ' },
        })
      );
    });

    test('sends GET request to /api/identity/user endpoint', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({ ok: true });

      await checkServerConnection();

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/identity/user',
        expect.objectContaining({
          method: 'GET',
        })
      );
    });

    test('returns true on 2xx response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({ ok: true, status: 200 });

      const result = await checkServerConnection();

      expect(result).toBe(true);
    });

    test('returns false on 4xx response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 401,
        text: () => Promise.resolve('Unauthorized'),
      });

      const result = await checkServerConnection();

      expect(result).toBe(false);
    });

    test('returns false on 5xx response', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockResolvedValue({
        ok: false,
        status: 500,
        text: () => Promise.resolve('Server Error'),
      });

      const result = await checkServerConnection();

      expect(result).toBe(false);
    });

    test('returns false on network failure', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      mockFetch.mockRejectedValue(new Error('Network error'));

      const result = await checkServerConnection();

      expect(result).toBe(false);
    });

    test('returns false when the server never responds (timeout)', async () => {
      mockGetActiveServerConfig.mockResolvedValue(testConfig);
      // Signal-aware mock that rejects on abort (like real fetch)
      mockFetch.mockImplementation((_url: string, options?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      });

      const promise = checkServerConnection();

      await jest.advanceTimersByTimeAsync(10_000);

      await expect(promise).resolves.toBe(false);
    });

    test('removes trailing slash from URL', async () => {
      mockGetActiveServerConfig.mockResolvedValue({
        ...testConfig,
        url: 'https://example.com/',
      });
      mockFetch.mockResolvedValue({ ok: true });

      await checkServerConnection();

      expect(mockFetch).toHaveBeenCalledWith(
        'https://example.com/api/identity/user',
        expect.anything()
      );
    });

    describe('HTTPS enforcement', () => {
      const originalDev = (global as any).__DEV__;

      afterEach(() => {
        (global as any).__DEV__ = originalDev;
      });

      test('returns false for HTTP URLs in production', async () => {
        (global as any).__DEV__ = false;
        mockGetActiveServerConfig.mockResolvedValue({
          ...testConfig,
          url: 'http://example.com',
        });

        const result = await checkServerConnection();

        expect(result).toBe(false);
        expect(mockFetch).not.toHaveBeenCalled();
      });

      test('returns false for HTTP URLs regardless of casing in production', async () => {
        (global as any).__DEV__ = false;
        mockGetActiveServerConfig.mockResolvedValue({
          ...testConfig,
          url: 'HTTP://EXAMPLE.COM',
        });

        const result = await checkServerConnection();

        expect(result).toBe(false);
        expect(mockFetch).not.toHaveBeenCalled();
      });

      test('allows HTTP URLs in development mode', async () => {
        (global as any).__DEV__ = true;
        mockGetActiveServerConfig.mockResolvedValue({
          ...testConfig,
          url: 'http://localhost:3000',
        });
        mockFetch.mockResolvedValue({ ok: true });

        const result = await checkServerConnection();

        expect(result).toBe(true);
        expect(mockFetch).toHaveBeenCalled();
      });

      test('allows HTTPS URLs in production', async () => {
        (global as any).__DEV__ = false;
        mockGetActiveServerConfig.mockResolvedValue(testConfig);
        mockFetch.mockResolvedValue({ ok: true });

        const result = await checkServerConnection();

        expect(result).toBe(true);
        expect(mockFetch).toHaveBeenCalled();
      });
    });
  });
});
