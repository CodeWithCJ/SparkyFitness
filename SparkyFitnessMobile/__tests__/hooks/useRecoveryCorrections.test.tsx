import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRecoveryCorrections } from '../../src/hooks/useRecoveryCorrections';

let mockServerId = 'srv-1';
let mockUserId = 'user-1';
let mockToday = '2026-12-27';
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: async () => ({ id: mockServerId }),
}));
jest.mock('../../src/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { id: mockUserId } }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { timezone: 'America/New_York' } }),
}));
jest.mock('@workspace/shared', () => ({
  ...jest.requireActual('@workspace/shared'),
  todayInZone: () => mockToday,
}));

function mount() {
  const client = new QueryClient();
  return renderHook(() => useRecoveryCorrections(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

describe('useRecoveryCorrections', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    mockServerId = 'srv-1';
    mockUserId = 'user-1';
    mockToday = '2026-12-27';
  });

  it('survives a restart today and is gone tomorrow', async () => {
    const first = mount();
    await act(() => first.result.current.setCorrection('calves', 'fresh'));
    await act(() => first.result.current.setCorrection('chest', 'tired'));
    await act(() => first.result.current.setCorrection('chest', null));
    await waitFor(() =>
      expect(first.result.current.corrections).toEqual({ calves: 'fresh' })
    );

    const restarted = mount();
    await waitFor(() =>
      expect(restarted.result.current.corrections).toEqual({ calves: 'fresh' })
    );
    mockToday = '2026-12-28';
    restarted.rerender({});
    expect(restarted.result.current.corrections).toEqual({});
  });

  it.each(['server', 'account'])('belongs to one %s', async (kind) => {
    const first = mount();
    await act(() => first.result.current.setCorrection('calves', 'fresh'));
    if (kind === 'server') mockServerId = 'srv-2';
    else mockUserId = 'user-2';
    const other = mount();
    await act(() => other.result.current.setCorrection('chest', 'tired'));
    await waitFor(() =>
      expect(other.result.current.corrections).toEqual({ chest: 'tired' })
    );
  });
});
