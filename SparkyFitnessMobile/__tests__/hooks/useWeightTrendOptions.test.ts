import { renderHook } from '@testing-library/react-native';
import { useWeightTrendOptions } from '../../src/hooks/useWeightTrendOptions';
import { usePreferences } from '../../src/hooks/usePreferences';

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(),
}));

const prefs = (preferences: Record<string, unknown> | undefined) =>
  jest.mocked(usePreferences).mockReturnValue({
    preferences,
    isLoading: false,
    isError: false,
    error: null,
    refetch: jest.fn(),
  } as never);

test('is the 7-day average with the default strength until the account chooses', () => {
  prefs(undefined);
  expect(renderHook(() => useWeightTrendOptions()).result.current).toEqual({
    method: 'sma',
    alpha: 0.25,
  });
  prefs({});
  expect(renderHook(() => useWeightTrendOptions()).result.current).toEqual({
    method: 'sma',
    alpha: 0.25,
  });
});

test('follows the account choice', () => {
  prefs({ weight_trend_smoothing: 'ema', weight_trend_ema_alpha: 0.1 });
  expect(renderHook(() => useWeightTrendOptions()).result.current).toEqual({
    method: 'ema',
    alpha: 0.1,
  });
});

test('falls back on an unknown method and keeps the strength in range', () => {
  prefs({ weight_trend_smoothing: 'kalman', weight_trend_ema_alpha: 9 });
  expect(renderHook(() => useWeightTrendOptions()).result.current).toEqual({
    method: 'sma',
    alpha: 0.5,
  });
});

test('does not make a new object while the choice is unchanged', () => {
  prefs({ weight_trend_smoothing: 'ema', weight_trend_ema_alpha: 0.2 });
  const { result, rerender } = renderHook(() => useWeightTrendOptions());
  const first = result.current;
  rerender({});
  expect(result.current).toBe(first);
});
