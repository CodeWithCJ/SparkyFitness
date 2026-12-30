import { act, renderHook } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { postManualSync } from '@/api/manualSyncRequest';
import { useManualSyncPolarMutation } from '@/hooks/Integrations/useIntegrations';

const mockToast = jest.fn();

jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
  toast: (...args: unknown[]) => mockToast(...args),
}));

jest.mock('@/api/manualSyncRequest', () => ({ postManualSync: jest.fn() }));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const mockPost = postManualSync as jest.MockedFunction<typeof postManualSync>;

const run = async (response: unknown) => {
  mockPost.mockResolvedValueOnce(response);
  const queryClient = new QueryClient();
  const { result } = renderHook(() => useManualSyncPolarMutation(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  await act(() => result.current.mutateAsync({ providerId: 'polar-1' }));
};

describe('useManualSyncPolarMutation', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows no warning when every date was synced', async () => {
    await run({ message: 'ok', warnings: [] });

    expect(mockToast).not.toHaveBeenCalled();
  });

  it('shows the dates that could not be synced', async () => {
    await run({ message: 'ok', warnings: ['June failed.', 'July failed.'] });

    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'June failed.\nJuly failed.',
        variant: 'destructive',
      })
    );
  });
});
