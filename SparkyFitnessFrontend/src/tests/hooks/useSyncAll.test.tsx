import { act, renderHook } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiCall, HttpApiError } from '@/api/api';
import { externalProviderKeys } from '@/api/keys/settings';
import { garminKeys } from '@/api/keys/integrations';
import { useSyncAllMutation } from '@/hooks/Integrations/useSyncAll';
import type { DataProvider } from '@/types/settings';

const mockToast = jest.fn();

jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
  toast: (...args: unknown[]) => mockToast(...args),
}));

jest.mock('@/api/api', () => ({
  ...jest.requireActual('@/api/api'),
  apiCall: jest.fn(),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ loggingLevel: 'ERROR' }),
}));

const mockApiCall = apiCall as jest.MockedFunction<typeof apiCall>;

const provider = (
  type: string,
  overrides: Partial<DataProvider> = {}
): DataProvider =>
  ({
    id: `${type}-1`,
    provider_type: type,
    is_active: true,
    ...overrides,
  }) as DataProvider;

const garminOk = {
  health: { processedEntries: 1 },
  activities: { processedEntries: 1 },
  nutrition: { processedEntries: 1 },
  failedPhases: [],
  serviceUnreachable: false,
};

const setup = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { Wrapper, invalidate };
};

const syncAll = async (providers: DataProvider[]) => {
  const { Wrapper, invalidate } = setup();
  const { result } = renderHook(() => useSyncAllMutation(), {
    wrapper: Wrapper,
  });
  await act(() => result.current.mutateAsync(providers));
  return invalidate;
};

describe('useSyncAllMutation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('syncs the connected providers one after another with the shared requests', async () => {
    mockApiCall.mockResolvedValue({});
    await syncAll([
      provider('fitbit', { has_token: true }),
      provider('hevy'),
      provider('polar', { has_token: true }),
    ]);

    expect(mockApiCall.mock.calls.map(([path]) => path)).toEqual([
      '/integrations/fitbit/sync',
      '/integrations/hevy/sync',
      '/integrations/polar/sync',
    ]);
    expect(JSON.parse(mockApiCall.mock.calls[2]?.[1]?.body as string)).toEqual({
      providerId: 'polar-1',
    });
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Success',
        description: 'Successfully synchronized 3 provider(s).',
      })
    );
  });

  it('skips providers that are inactive, unknown or without a token', async () => {
    mockApiCall.mockResolvedValue({});
    await syncAll([
      provider('fitbit'),
      provider('oura', { has_token: true, is_active: false }),
      provider('openfoodfacts'),
      provider('strava', { has_token: true }),
    ]);

    expect(mockApiCall.mock.calls.map(([path]) => path)).toEqual([
      '/integrations/strava/sync',
    ]);
  });

  it('says so when there is nothing to sync', async () => {
    const { Wrapper } = setup();
    const { result } = renderHook(() => useSyncAllMutation(), {
      wrapper: Wrapper,
    });
    await act(async () => {
      await expect(
        result.current.mutateAsync([provider('openfoodfacts')])
      ).rejects.toThrow('NO_PROVIDERS');
    });
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'No active providers found to sync.',
      })
    );
  });

  describe('Garmin', () => {
    const expectGarminStatusInvalidated = (
      invalidate: ReturnType<typeof setup>['invalidate']
    ) => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: garminKeys.status });
    };

    it('shows the Garmin warning instead of a success toast', async () => {
      mockApiCall.mockResolvedValueOnce({
        ...garminOk,
        failedPhases: ['nutrition'],
        serviceUnreachable: true,
      });

      const invalidate = await syncAll([provider('garmin')]);

      expect(mockToast).toHaveBeenCalledTimes(1);
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Garmin unreachable',
          variant: 'destructive',
        })
      );
      expectGarminStatusInvalidated(invalidate);
    });

    it('counts a complete Garmin sync as a success', async () => {
      mockApiCall.mockResolvedValueOnce(garminOk);

      const invalidate = await syncAll([provider('garmin')]);

      expect(mockToast).toHaveBeenCalledTimes(1);
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Success' })
      );
      expectGarminStatusInvalidated(invalidate);
    });

    it('keeps an earlier Garmin warning when a later Garmin sync is clean', async () => {
      mockApiCall
        .mockResolvedValueOnce({ ...garminOk, failedPhases: ['nutrition'] })
        .mockResolvedValueOnce(garminOk);

      await syncAll([
        provider('garmin'),
        provider('garmin', { id: 'garmin-2' }),
      ]);

      expect(mockToast).toHaveBeenCalledTimes(2);
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Garmin sync incomplete' })
      );
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Success',
          description: 'Successfully synchronized 1 provider(s).',
        })
      );
    });

    it('refreshes the Garmin status when its sync request fails', async () => {
      mockApiCall.mockRejectedValueOnce(new Error('network down'));

      const invalidate = await syncAll([provider('garmin')]);

      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Error' })
      );
      expectGarminStatusInvalidated(invalidate);
    });
  });

  describe('ZeppBridge', () => {
    const zepp = (failed: number) => ({
      sleepImported: 1,
      workoutsImported: 2,
      workoutDetailsImported: 2,
      workoutDetailsFailed: 0,
      failed,
      metricDays: 3,
      recordsSkipped: 0,
    });

    it('reports a sync with failed records as incomplete and a failure', async () => {
      mockApiCall.mockResolvedValueOnce(zepp(2));

      const invalidate = await syncAll([provider('zeppbridge')]);

      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'ZeppBridge synced with problems',
          variant: 'destructive',
        })
      );
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Error',
          description: 'Failed to synchronize 1 provider(s).',
        })
      );
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: externalProviderKeys.lists(),
      });
    });

    it('counts a clean sync as a success', async () => {
      mockApiCall.mockResolvedValueOnce(zepp(0));

      await syncAll([provider('zeppbridge')]);

      expect(mockToast).toHaveBeenCalledTimes(1);
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Success' })
      );
    });
  });

  it('does not count a 409 "already running" as a failure', async () => {
    mockApiCall
      .mockRejectedValueOnce(
        new HttpApiError('Already syncing', 409, 'SYNC_ALREADY_RUNNING')
      )
      .mockResolvedValueOnce({});

    await syncAll([
      provider('hevy', { provider_name: 'My Hevy' }),
      provider('liftosaur'),
    ]);

    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'My Hevy is already syncing.' })
    );
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Success',
        description: 'Successfully synchronized 1 provider(s).',
      })
    );
    expect(mockToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Error' })
    );
  });

  it('keeps going after a provider fails', async () => {
    mockApiCall
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({});

    await syncAll([provider('hevy'), provider('intervals')]);

    expect(mockApiCall).toHaveBeenCalledTimes(2);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Error',
        description: 'Failed to synchronize 1 provider(s).',
      })
    );
  });

  it('refreshes the provider list after Liftosaur, Intervals and ZeppBridge', async () => {
    mockApiCall.mockResolvedValue({});
    const invalidate = await syncAll([provider('liftosaur')]);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: externalProviderKeys.lists(),
    });
  });
});
