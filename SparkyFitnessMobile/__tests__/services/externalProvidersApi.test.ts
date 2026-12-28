import { fetchExternalProviders } from '../../src/services/api/externalProvidersApi';
import { withOfflineFallback } from '../../src/offline/withOfflineFallback';
import { apiFetch } from '../../src/services/api/apiClient';

jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));
jest.mock('../../src/offline/withOfflineFallback', () => ({
  withOfflineFallback: jest.fn(),
}));

describe('fetchExternalProviders', () => {
  beforeEach(() => jest.clearAllMocks());

  it('asks the server and keeps the answer on the phone for offline use', async () => {
    const providers = [
      {
        id: 'g',
        provider_name: 'Garmin',
        provider_type: 'garmin',
        is_active: true,
      },
    ];
    jest.mocked(apiFetch).mockResolvedValue(providers);
    jest
      .mocked(withOfflineFallback)
      .mockImplementation(async ({ fetch }) => fetch());

    await expect(fetchExternalProviders()).resolves.toEqual(providers);

    expect(apiFetch).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: '/api/external-providers' })
    );
    const options = jest.mocked(withOfflineFallback).mock.calls[0]?.[0];
    expect(options?.store).toBeDefined();
    expect(options?.read).toBeDefined();
  });
});
