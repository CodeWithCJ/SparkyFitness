import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { apiCall } from '@/api/api';
import {
  useClearCoachThread,
  useCoachSettings,
  useCoachUnread,
} from '@/hooks/Coaches/useCoaches';

jest.mock('@/api/api', () => ({ apiCall: jest.fn(async () => ({})) }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, text: string) => text }),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: false }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'me' } }),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({ isEnabled: () => true }),
}));
jest.mock('@/hooks/useInvalidateKeys', () => ({
  useDiaryInvalidation: () => jest.fn(),
}));

it('names the profile when it clears a thread and reads what changed', async () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => {
      useCoachSettings();
      useCoachUnread();
      return useClearCoachThread('me');
    },
    { wrapper }
  );
  await waitFor(() => expect(apiCall).toHaveBeenCalledTimes(2));
  await act(() => result.current.mutateAsync('coach-1'));
  await waitFor(() => expect(apiCall).toHaveBeenCalledTimes(5));
  for (const [path, options] of jest.mocked(apiCall).mock.calls)
    expect([path, options?.headers]).toEqual([
      path,
      { 'x-on-behalf-of-user-id': 'me' },
    ]);
  client.clear();
});
