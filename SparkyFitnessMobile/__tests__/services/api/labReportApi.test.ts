import { scanLabReport } from '../../../src/services/api/labReportApi';
import { apiFetch } from '../../../src/services/api/apiClient';
import { ApiError } from '../../../src/services/api/errors';

jest.mock('../../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(async () => ({ id: 'server-a' })),
}));
jest.mock('../../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
}));

const mockApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;
const JOB = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const report = { lab_name: 'Lab', collected_on: null, results: [] };

beforeEach(() => {
  jest.useFakeTimers();
  mockApiFetch.mockReset();
});
afterEach(() => jest.useRealTimers());

it('starts a job and polls until the report is done', async () => {
  mockApiFetch
    .mockResolvedValueOnce({ job_id: JOB })
    .mockResolvedValueOnce({ status: 'running' })
    .mockResolvedValueOnce({ status: 'done', report });

  const promise = scanLabReport('doc', 'application/pdf');
  await jest.advanceTimersByTimeAsync(20_000);

  await expect(promise).resolves.toEqual({ report });
  expect(mockApiFetch.mock.calls[0]![0].endpoint).toBe(
    '/api/v2/lab-reports/scan-jobs'
  );
  expect(mockApiFetch.mock.calls[2]![0].endpoint).toBe(
    `/api/v2/lab-reports/scan-jobs/${JOB}`
  );
});

it('throws the status and message of a failed job', async () => {
  mockApiFetch.mockResolvedValueOnce({ job_id: JOB }).mockResolvedValueOnce({
    status: 'failed',
    http_status: 504,
    error: 'The AI provider timed out.',
  });

  const promise = scanLabReport('doc', 'application/pdf');
  const assertion = expect(promise).rejects.toMatchObject({
    statusCode: 504,
    message: 'The AI provider timed out.',
  });
  await jest.advanceTimersByTimeAsync(20_000);
  await assertion;
});

it('uses the single long request on a server without job routes', async () => {
  mockApiFetch
    .mockRejectedValueOnce(new ApiError('not found', 404))
    .mockResolvedValueOnce({ report });

  await expect(scanLabReport('doc', 'application/pdf')).resolves.toEqual({
    report,
  });
  expect(mockApiFetch.mock.calls[1]![0].endpoint).toBe(
    '/api/v2/lab-reports/scan'
  );
});

it('sends every request to the server the scan started on', async () => {
  mockApiFetch
    .mockResolvedValueOnce({ job_id: JOB })
    .mockResolvedValueOnce({ status: 'done', report });

  const promise = scanLabReport('doc', 'application/pdf');
  await jest.advanceTimersByTimeAsync(20_000);
  await promise;

  for (const call of mockApiFetch.mock.calls) {
    expect(call[0].serverConfig).toEqual({ id: 'server-a' });
  }
});

it('keeps the fallback on the original server too', async () => {
  mockApiFetch
    .mockRejectedValueOnce(new ApiError('not found', 404))
    .mockResolvedValueOnce({ report });

  await scanLabReport('doc', 'application/pdf');
  expect(mockApiFetch.mock.calls[1]![0].serverConfig).toEqual({
    id: 'server-a',
  });
});
