import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import AchievementNews from '../../../src/components/achievements/AchievementNews';
import * as achievementsApi from '../../../src/services/api/achievementsApi';

jest.mock('../../../src/services/api/achievementsApi');
jest.mock('../../../src/components/ActiveWorkoutBar', () => ({
  navigationRef: { isReady: () => false, navigate: jest.fn() },
}));
jest.mock('../../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => true }),
}));

const api = jest.mocked(achievementsApi);
const overview = {
  level: { level: 12 },
  last_seen_level: 11,
  badges: [],
} as unknown as Awaited<ReturnType<typeof achievementsApi.fetchAchievements>>;

describe('AchievementNews', () => {
  it('tells the next account its news even when it matches the last one', async () => {
    api.fetchAchievementsStatus.mockResolvedValue({ enabled: true });
    api.fetchAchievements.mockImplementation(async () => ({ ...overview }));
    api.markAchievementsSeen.mockResolvedValue(undefined);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const view = render(
      <QueryClientProvider client={client}>
        <AchievementNews />
      </QueryClientProvider>
    );
    await waitFor(() => expect(Toast.show).toHaveBeenCalledTimes(1));

    // What useAuth does when the account or server changes. The next account's
    // overview can be cached before this renders again, with no empty render
    // in between.
    await act(async () => {
      client.clear();
      await client.prefetchQuery({
        queryKey: ['achievements', 'status'],
        queryFn: achievementsApi.fetchAchievementsStatus,
      });
      await client.prefetchQuery({
        queryKey: ['achievements', 'overview'],
        queryFn: achievementsApi.fetchAchievements,
      });
    });
    view.rerender(
      <QueryClientProvider client={client}>
        <AchievementNews />
      </QueryClientProvider>
    );

    await waitFor(() => expect(Toast.show).toHaveBeenCalledTimes(2));
    expect(api.markAchievementsSeen).toHaveBeenCalledTimes(2);
    client.clear();
  });
});
