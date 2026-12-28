import { scanLabReport } from '@/api/Labs/labResultsApi';
import { HttpApiError, apiCall } from '@/api/api';

jest.mock('@/api/api', () => {
  class HttpApiError extends Error {
    constructor(
      message: string,
      readonly status: number
    ) {
      super(message);
    }
  }
  return { apiCall: jest.fn(), HttpApiError };
});

const mockApiCall = apiCall as jest.Mock;
const JOB = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const report = { lab_name: 'Lab', collected_on: null, results: [] };

beforeEach(() => {
  jest.useFakeTimers();
  mockApiCall.mockReset();
});
afterEach(() => jest.useRealTimers());

it('polls the job until the report is done', async () => {
  mockApiCall
    .mockResolvedValueOnce({ job_id: JOB })
    .mockResolvedValueOnce({ status: 'running' })
    .mockResolvedValueOnce({ status: 'done', report });
  const promise = scanLabReport('doc', 'application/pdf');
  await jest.advanceTimersByTimeAsync(20_000);
  await expect(promise).resolves.toEqual({ report });
});

it('throws the failure with its status', async () => {
  mockApiCall.mockResolvedValueOnce({ job_id: JOB }).mockResolvedValueOnce({
    status: 'failed',
    http_status: 504,
    error: 'The AI provider timed out.',
  });
  const promise = scanLabReport('doc', 'application/pdf');
  const assertion = expect(promise).rejects.toMatchObject({
    status: 504,
    message: 'The AI provider timed out.',
  });
  await jest.advanceTimersByTimeAsync(20_000);
  await assertion;
});

it('falls back to the single request on a server without job routes', async () => {
  mockApiCall
    .mockRejectedValueOnce(new HttpApiError('nope', 404))
    .mockResolvedValueOnce({ report });
  await expect(scanLabReport('doc', 'application/pdf')).resolves.toEqual({
    report,
  });
  expect(mockApiCall.mock.calls[1]![0]).toBe('/v2/lab-reports/scan');
});

it('asks again after a proxy error while the job runs, without starting a second scan', async () => {
  mockApiCall
    .mockResolvedValueOnce({ job_id: JOB })
    .mockRejectedValueOnce(new HttpApiError('bad gateway', 502))
    .mockResolvedValueOnce({ status: 'done', report });
  const promise = scanLabReport('doc', 'application/pdf');
  await jest.advanceTimersByTimeAsync(30_000);
  await expect(promise).resolves.toEqual({ report });
  const starts = mockApiCall.mock.calls.filter(
    (c) => c[0] === '/v2/lab-reports/scan-jobs'
  );
  expect(starts).toHaveLength(1);
});

it('stops on an error that will not pass', async () => {
  mockApiCall
    .mockResolvedValueOnce({ job_id: JOB })
    .mockRejectedValueOnce(new HttpApiError('gone', 404));
  const promise = scanLabReport('doc', 'application/pdf');
  const assertion = expect(promise).rejects.toMatchObject({ status: 404 });
  await jest.advanceTimersByTimeAsync(20_000);
  await assertion;
});

it('gives up at the deadline and aborts the request still waiting', async () => {
  mockApiCall.mockResolvedValueOnce({ job_id: JOB });
  mockApiCall.mockImplementation(
    (_url: string, options?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () =>
          reject(new Error('aborted'))
        );
      })
  );
  const promise = scanLabReport('doc', 'application/pdf');
  const assertion = expect(promise).rejects.toMatchObject({ status: 504 });
  await jest.advanceTimersByTimeAsync(36 * 60_000);
  await assertion;
});
