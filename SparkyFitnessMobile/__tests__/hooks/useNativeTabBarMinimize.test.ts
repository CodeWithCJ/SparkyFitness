import { act, renderHook } from '@testing-library/react-native';
import { useNativeTabBarMinimize } from '../../src/hooks/useNativeTabBarMinimize';
import { useTabBarVisibilityStore } from '../../src/stores/tabBarVisibilityStore';

const setHidden = (hidden: boolean) =>
  act(() => useTabBarVisibilityStore.getState().setHidden(hidden));

describe('useNativeTabBarMinimize', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useTabBarVisibilityStore.getState().setHidden(false);
  });
  afterEach(() => jest.useRealTimers());

  it('lets iOS shrink the bar except just after a scroll up', async () => {
    const { result } = await renderHook(() => useNativeTabBarMinimize());
    expect(result.current).toBe('onScrollDown');

    await setHidden(true);
    expect(result.current).toBe('onScrollDown');

    await setHidden(false);
    expect(result.current).toBe('never');

    await act(() => jest.advanceTimersByTime(400));
    expect(result.current).toBe('onScrollDown');
  });
});
