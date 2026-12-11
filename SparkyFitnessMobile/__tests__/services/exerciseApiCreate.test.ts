import { createExercise } from '../../src/services/api/exerciseApi';
import { getActiveServerConfig } from '../../src/services/storage';
import { getAuthHeaders } from '../../src/services/api/authService';
import { fetchWithTimeout } from '../../src/utils/concurrency';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
  proxyHeadersToRecord: jest.fn(() => ({})),
}));

jest.mock('../../src/services/api/authService', () => ({
  getAuthHeaders: jest.fn(() => ({})),
  notifySessionExpired: jest.fn(),
}));

jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

jest.mock('../../src/utils/concurrency', () => ({
  UPLOAD_TIMEOUT_MS: 30000,
  fetchWithTimeout: jest.fn(),
}));

const mockFetch = fetchWithTimeout as jest.MockedFunction<
  typeof fetchWithTimeout
>;

/** The exerciseData field of the multipart request the last call sent. */
const sentExerciseData = (): Record<string, unknown> => {
  const options = mockFetch.mock.calls.at(-1)![1] as { body: FormData };
  return JSON.parse(String(options.body.get('exerciseData')));
};

describe('createExercise sharing (#2435)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(getActiveServerConfig)
      .mockResolvedValue({ id: 's1', url: 'https://example.com' } as any);
    jest.mocked(getAuthHeaders).mockReturnValue({} as any);
    mockFetch.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({ id: 'ex-1', name: 'Rowing', category: 'cardio' }),
    } as any);
  });

  it('keeps an exercise private unless the payload says otherwise', async () => {
    await createExercise({
      name: 'Rowing',
      category: 'cardio',
      description: null,
    });
    expect(sentExerciseData()).toMatchObject({
      shared_with_public: false,
      is_custom: true,
      source: 'custom',
    });
  });

  it('sends the chosen share value instead of forcing it private', async () => {
    await createExercise({
      name: 'Rowing',
      category: 'cardio',
      description: null,
      shared_with_public: true,
    });
    expect(sentExerciseData()).toMatchObject({ shared_with_public: true });

    await createExercise({
      name: 'Rowing',
      category: 'cardio',
      description: null,
      shared_with_public: false,
    });
    expect(sentExerciseData()).toMatchObject({ shared_with_public: false });
  });
});
