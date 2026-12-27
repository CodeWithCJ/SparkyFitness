import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fetchGarminStatus } from '@/api/Settings/externalProviderService';
import { useGarminLinked } from '@/hooks/Integrations/useGarminWorkoutPush';

jest.mock('@/api/Settings/externalProviderService', () => ({
  fetchGarminStatus: jest.fn(),
}));

jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: jest.fn() }),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const mockStatus = fetchGarminStatus as jest.MockedFunction<
  typeof fetchGarminStatus
>;

const linkedAs = async (providerType: string) => {
  mockStatus.mockResolvedValue({
    isLinked: true,
    lastUpdated: '2026-12-01T08:00:00Z',
    tokenExpiresAt: '2026-12-02T08:00:00Z',
    providerType,
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useGarminLinked(true), { wrapper });
  // Read only once the status has arrived, since false is also the answer
  // while it loads.
  await waitFor(() =>
    expect(client.getQueryCache().getAll()[0]?.state.status).toBe('success')
  );
  return result;
};

describe('useGarminLinked', () => {
  beforeEach(() => mockStatus.mockReset());

  it('offers sending workouts to an account linked by sign-in', async () => {
    const result = await linkedAs('garmin');
    expect(result.current).toBe(true);
  });

  it('does not offer it for a read-only Personal API key connection', async () => {
    const result = await linkedAs('garmin_personal');
    expect(result.current).toBe(false);
  });
});
