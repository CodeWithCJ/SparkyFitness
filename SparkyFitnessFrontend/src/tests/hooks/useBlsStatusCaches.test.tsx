import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { BlsCatalogStatusResponse } from '@workspace/shared';
import { useBlsStatusQuery } from '@/hooks/Foods/useBls';
import { fetchBlsStatus } from '@/api/Foods/bls';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/api/Foods/bls', () => ({
  fetchBlsStatus: jest.fn(),
  triggerBlsBulkImport: jest.fn(),
  deleteBlsCatalog: jest.fn(),
}));

const idleImport = {
  userId: 'admin-1',
  isRunning: false,
  status: 'idle' as const,
  progress: 0,
  total: 0,
  processed: 0,
  imported: 0,
  updated: 0,
};

type ImportOverrides = Partial<Omit<typeof idleImport, 'status'>> & {
  status?: 'idle' | 'running' | 'completed' | 'failed';
  error?: string;
  lockHeld?: boolean;
};

function status(
  releaseId: string | null,
  importOverrides: ImportOverrides = {}
): BlsCatalogStatusResponse {
  return {
    import: { ...idleImport, ...importOverrides },
    catalog: releaseId
      ? {
          releaseId,
          version: '4.0 (2025)',
          foodCount: 7140,
          displayName: 'German Nutrient Database (BLS)',
        }
      : null,
  };
}

function setup(client?: QueryClient) {
  const queryClient =
    client ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useBlsStatusQuery(), { wrapper });
  return { hook, invalidate };
}

/** Keys the food-search invalidation touches (the status query is not one). */
function foodCacheInvalidations(invalidate: jest.SpyInstance) {
  return invalidate.mock.calls.filter(
    ([filters]) =>
      (filters as { queryKey?: readonly unknown[] })?.queryKey?.[0] !== 'bls'
  );
}

async function refetchWith(
  hook: ReturnType<typeof setup>['hook'],
  next: BlsCatalogStatusResponse
) {
  jest.mocked(fetchBlsStatus).mockResolvedValueOnce(next);
  await hook.result.current.refetch();
  await waitFor(() => expect(hook.result.current.data).toEqual(next));
}

beforeEach(() => jest.resetAllMocks());

describe('useBlsStatusQuery cache invalidation follows the live release', () => {
  it('treats the first observation as the baseline and refreshes nothing', async () => {
    jest.mocked(fetchBlsStatus).mockResolvedValueOnce(status('release-a'));
    const { hook, invalidate } = setup();
    await waitFor(() => expect(hook.result.current.data).toBeDefined());

    expect(foodCacheInvalidations(invalidate)).toHaveLength(0);
  });

  it('refreshes when another administrator put a different release live, even if the latest job reads failed', async () => {
    jest.mocked(fetchBlsStatus).mockResolvedValueOnce(status('release-a'));
    const { hook, invalidate } = setup();
    await waitFor(() => expect(hook.result.current.data).toBeDefined());

    // Release B went live, then a later attempt failed and is now the latest
    // job: this tab never saw "completed".
    await refetchWith(
      hook,
      status('release-b', { status: 'failed', error: 'stopped' })
    );

    await waitFor(() =>
      expect(foodCacheInvalidations(invalidate).length).toBeGreaterThan(0)
    );
  });

  it('refreshes when the catalog is deleted elsewhere', async () => {
    jest.mocked(fetchBlsStatus).mockResolvedValueOnce(status('release-a'));
    const { hook, invalidate } = setup();
    await waitFor(() => expect(hook.result.current.data).toBeDefined());

    await refetchWith(hook, status(null));

    await waitFor(() =>
      expect(foodCacheInvalidations(invalidate).length).toBeGreaterThan(0)
    );
  });

  it('keeps its baseline across mounts: a change made while it was unmounted is noticed', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    jest.mocked(fetchBlsStatus).mockResolvedValueOnce(status('release-a'));
    const first = setup(client);
    await waitFor(() => expect(first.hook.result.current.data).toBeDefined());
    first.hook.unmount();
    // The cached status is gone with the observer's data being stale; the
    // catalog changed elsewhere in the meantime.
    client.removeQueries({ queryKey: ['bls', 'status'] });

    jest.mocked(fetchBlsStatus).mockResolvedValueOnce(status('release-b'));
    const second = setup(client);
    await waitFor(() => expect(second.hook.result.current.data).toBeDefined());

    await waitFor(() =>
      expect(foodCacheInvalidations(second.invalidate).length).toBeGreaterThan(
        0
      )
    );
  });

  it('does not refresh while the same release stays live', async () => {
    jest.mocked(fetchBlsStatus).mockResolvedValueOnce(status('release-a'));
    const { hook, invalidate } = setup();
    await waitFor(() => expect(hook.result.current.data).toBeDefined());

    await refetchWith(hook, status('release-a', { lockHeld: true }));

    expect(foodCacheInvalidations(invalidate)).toHaveLength(0);
  });
});
