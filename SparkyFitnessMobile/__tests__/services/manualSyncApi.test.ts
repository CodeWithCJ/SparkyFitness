import { apiFetch } from '../../src/services/api/apiClient';
import { ApiError } from '../../src/services/api/errors';
import { TimeoutError } from '../../src/utils/concurrency';
import {
  MANUAL_SYNC_READ_ONLY_CODE,
  MANUAL_SYNC_SLOW_STATUS,
  MANUAL_SYNC_TIMEOUT_MS,
  manualSyncErrorOf,
  postManualSync,
} from '../../src/services/api/manualSyncApi';

jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));

const mockApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;

describe('manualSyncApi', () => {
  beforeEach(() => jest.clearAllMocks());

  it('posts the shared request under /api with a long timeout and no logged body', async () => {
    mockApiFetch.mockResolvedValue({ failedPhases: [] });
    await postManualSync(
      {
        path: '/integrations/garmin/sync',
        method: 'POST',
        body: { startDate: undefined },
      },
      { id: 'g', provider_type: 'garmin', is_active: true }
    );

    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    expect(mockApiFetch.mock.calls[0]?.[0]).toMatchObject({
      endpoint: '/api/integrations/garmin/sync',
      method: 'POST',
      timeoutMs: MANUAL_SYNC_TIMEOUT_MS,
      logResponseBody: false,
    });
    expect(MANUAL_SYNC_TIMEOUT_MS).toBeGreaterThan(30_000);
  });

  describe('errors', () => {
    it('reads a 409 busy code from the body', () => {
      expect(
        manualSyncErrorOf(
          new ApiError('409', 409, '{"code":"SYNC_ALREADY_RUNNING"}')
        )
      ).toEqual({ status: 409, code: 'SYNC_ALREADY_RUNNING' });
    });

    it('marks a read-only key refusal', () => {
      expect(
        manualSyncErrorOf(
          new ApiError('403', 403, '{"error":"This API key is read-only."}')
        )
      ).toEqual({ status: 403, code: MANUAL_SYNC_READ_ONLY_CODE });
    });

    it('treats a timeout as still syncing', () => {
      expect(manualSyncErrorOf(new TimeoutError('Sync', 1))).toEqual({
        status: MANUAL_SYNC_SLOW_STATUS,
      });
    });

    it('survives a body that is not JSON and an unknown error', () => {
      expect(manualSyncErrorOf(new ApiError('500', 500, 'oops'))).toEqual({
        status: 500,
      });
      expect(manualSyncErrorOf(new Error('x'))).toEqual({});
    });
  });
});
