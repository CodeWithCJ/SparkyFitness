import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import {
  PreferencesProvider,
  usePreferences,
} from '@/contexts/PreferencesContext';

const mockUser = { id: 'owner', activeUserId: 'owner' };
const mockSave = jest.fn();
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser, loading: false }),
}));
jest.mock('@/hooks/Settings/usePreferences', () => ({
  preferencesOptions: {
    user: () => ({ queryKey: ['user'] }),
    nutrients: () => ({ queryKey: ['nutrients'] }),
  },
  useUpdatePreferencesMutation: () => ({ mutateAsync: mockSave }),
}));
jest.mock('@/hooks/Settings/useWaterContainers', () => ({
  useCreateWaterContainerMutation: () => ({ mutateAsync: jest.fn() }),
  useSetPrimaryWaterContainerMutation: () => ({ mutateAsync: jest.fn() }),
}));

const baseServerPreferences = {
  timezone: 'America/New_York',
  time_format: 'HH:mm',
  date_format: 'yyyy-MM-dd',
  default_weight_unit: 'kg',
  default_measurement_unit: 'cm',
  default_distance_unit: 'km',
};

async function setup(extra: Record<string, unknown> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  jest
    .spyOn(client, 'fetchQuery')
    .mockImplementation(async (options) =>
      options.queryKey[0] === 'user'
        ? { ...baseServerPreferences, ...extra }
        : []
    );
  mockSave.mockReset();
  mockSave.mockImplementation(async (updates) => ({
    ...baseServerPreferences,
    ...extra,
    ...updates,
  }));
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>
      <PreferencesProvider>{children}</PreferencesProvider>
    </QueryClientProvider>
  );
  const hook = renderHook(() => usePreferences(), { wrapper });
  await waitFor(() => expect(hook.result.current.timeFormat).toBe('HH:mm'));
  return { ...hook, client };
}

test('a server that predates the setting keeps the 7-day average', async () => {
  const { result, client } = await setup();
  expect(result.current.weightTrendSmoothing).toBe('sma');
  expect(result.current.weightTrendEmaAlpha).toBe(0.25);
  client.clear();
});

test('loads the saved method and strength', async () => {
  const { result, client } = await setup({
    weight_trend_smoothing: 'ema',
    weight_trend_ema_alpha: 0.1,
  });
  expect(result.current.weightTrendSmoothing).toBe('ema');
  expect(result.current.weightTrendEmaAlpha).toBe(0.1);
  client.clear();
});

test('falls back on a method it does not know and keeps a strength inside the supported range', async () => {
  const unknown = await setup({
    weight_trend_smoothing: 'kalman',
    weight_trend_ema_alpha: 9,
  });
  expect(unknown.result.current.weightTrendSmoothing).toBe('sma');
  expect(unknown.result.current.weightTrendEmaAlpha).toBe(0.5);
  unknown.client.clear();

  const tiny = await setup({
    weight_trend_smoothing: 'ema',
    weight_trend_ema_alpha: 0.001,
  });
  expect(tiny.result.current.weightTrendEmaAlpha).toBe(0.05);
  tiny.client.clear();
});

test('saves the chosen method and strength, and sends the changed ones with any other save', async () => {
  const { result, client } = await setup();

  act(() => {
    result.current.setWeightTrendSmoothing('ema');
    result.current.setWeightTrendEmaAlpha(0.3);
  });
  expect(result.current.weightTrendSmoothing).toBe('ema');

  act(() => {
    void result.current.saveAllPreferences({ firstDayOfWeek: 1 });
  });
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({
        weight_trend_smoothing: 'ema',
        weight_trend_ema_alpha: 0.3,
        first_day_of_week: 1,
      })
    )
  );
  client.clear();
});

test('an explicit edit passed to the save wins over what is on screen', async () => {
  const { result, client } = await setup({
    weight_trend_smoothing: 'ema',
    weight_trend_ema_alpha: 0.2,
  });
  act(() => {
    void result.current.saveAllPreferences({
      weightTrendSmoothing: 'sma',
      weightTrendEmaAlpha: 0.4,
    });
  });
  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({
        weight_trend_smoothing: 'sma',
        weight_trend_ema_alpha: 0.4,
      })
    )
  );
  client.clear();
});

test("an unrelated save leaves the stored smoothing alone, so another device's choice is not overwritten", async () => {
  const { result, client } = await setup({
    weight_trend_smoothing: 'ema',
    weight_trend_ema_alpha: 0.2,
  });
  act(() => {
    void result.current.saveAllPreferences({ firstDayOfWeek: 1 });
  });
  await waitFor(() => expect(mockSave).toHaveBeenCalled());
  const sent = mockSave.mock.calls.at(-1)?.[0] as Record<string, unknown>;
  expect(sent['first_day_of_week']).toBe(1);
  expect(sent).not.toHaveProperty('weight_trend_smoothing');
  expect(sent).not.toHaveProperty('weight_trend_ema_alpha');
  client.clear();
});

const sentMethods = () =>
  mockSave.mock.calls.map(
    (call) => (call[0] as Record<string, unknown>)['weight_trend_smoothing']
  );

test('a revert queued behind a slow save still reaches the server', async () => {
  const { result, client } = await setup();
  let release: () => void = () => undefined;
  mockSave.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      })
  );

  act(() => result.current.setWeightTrendSmoothing('ema'));
  act(() => {
    void result.current.saveAllPreferences();
  });
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
  // Back to the value the screen loaded with, while the first save is still out.
  act(() => result.current.setWeightTrendSmoothing('sma'));
  act(() => {
    void result.current.saveAllPreferences();
  });
  act(() => release());

  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(2));
  expect(sentMethods()).toEqual(['ema', 'sma']);
  client.clear();
});

test('a revert after a save whose reload failed still reaches the server', async () => {
  const { result, client } = await setup();
  jest.spyOn(client, 'fetchQuery').mockRejectedValue(new Error('offline'));

  act(() => result.current.setWeightTrendSmoothing('ema'));
  act(() => {
    void result.current.saveAllPreferences();
  });
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
  act(() => result.current.setWeightTrendSmoothing('sma'));
  act(() => {
    void result.current.saveAllPreferences();
  });

  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(2));
  expect(sentMethods()).toEqual(['ema', 'sma']);
  client.clear();
});
