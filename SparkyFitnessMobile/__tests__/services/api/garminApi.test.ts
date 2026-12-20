import { apiFetch } from '../../../src/services/api/apiClient';
import { fetchGarminLinked } from '../../../src/services/api/garminApi';

jest.mock('../../../src/services/api/apiClient');

const mockedApiFetch = jest.mocked(apiFetch);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('fetchGarminLinked', () => {
  it('is true for a sign-in connection', async () => {
    mockedApiFetch.mockResolvedValue({
      isLinked: true,
      providerType: 'garmin',
    } as never);
    await expect(fetchGarminLinked()).resolves.toBe(true);
  });

  it('is false for a Personal API key connection, which cannot send workouts', async () => {
    mockedApiFetch.mockResolvedValue({
      isLinked: true,
      providerType: 'garmin_personal',
    } as never);
    await expect(fetchGarminLinked()).resolves.toBe(false);
  });

  it('is true for an older server that sends no provider type', async () => {
    mockedApiFetch.mockResolvedValue({ isLinked: true } as never);
    await expect(fetchGarminLinked()).resolves.toBe(true);
  });

  it('is false when nothing is linked', async () => {
    mockedApiFetch.mockResolvedValue({ isLinked: false } as never);
    await expect(fetchGarminLinked()).resolves.toBe(false);
  });
});
