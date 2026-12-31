import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useRecoveryCorrections } from '@/hooks/Exercises/useRecoveryCorrections';

let actingOnBehalf = false;
let today = '2026-12-27';
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'me' } }),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: actingOnBehalf }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ timezone: 'UTC' }),
}));
jest.mock('@workspace/shared', () => ({
  ...jest.requireActual('@workspace/shared'),
  todayInZone: () => today,
}));

function mount() {
  const client = new QueryClient();
  return renderHook(() => useRecoveryCorrections(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

describe('useRecoveryCorrections', () => {
  beforeEach(() => {
    localStorage.clear();
    actingOnBehalf = false;
    today = '2026-12-27';
  });

  it('keeps a label today, goes back to the estimate, and forgets tomorrow', async () => {
    const first = mount();
    act(() => first.result.current.setCorrection!('calves', 'fresh'));
    act(() => first.result.current.setCorrection!('chest', 'tired'));
    await waitFor(() =>
      expect(first.result.current.corrections).toEqual({
        calves: 'fresh',
        chest: 'tired',
      })
    );
    act(() => first.result.current.setCorrection!('chest', null));

    const reloaded = mount();
    await waitFor(() =>
      expect(reloaded.result.current.corrections).toEqual({ calves: 'fresh' })
    );

    today = '2026-12-28';
    reloaded.rerender();
    expect(reloaded.result.current.corrections).toEqual({});
  });

  it('is off while acting for someone else', () => {
    localStorage.setItem(
      'recoveryCorrections:me',
      JSON.stringify({ day: today, labels: { calves: 'fresh' } })
    );
    actingOnBehalf = true;
    const { result } = mount();
    expect(result.current.corrections).toEqual({});
    expect(result.current.setCorrection).toBeUndefined();
  });
});
