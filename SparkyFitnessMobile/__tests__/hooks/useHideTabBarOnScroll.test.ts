import { act, renderHook } from '@testing-library/react-native';
import {
  useHideTabBarOnScroll,
  useShowTabBarOnChange,
} from '../../src/hooks/useHideTabBarOnScroll';
import { useTabBarVisibilityStore } from '../../src/stores/tabBarVisibilityStore';

const scrollEvent = (y: number, contentHeight = 2000) =>
  ({
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { width: 390, height: contentHeight },
      layoutMeasurement: { width: 390, height: 700 },
    },
  }) as Parameters<ReturnType<typeof useHideTabBarOnScroll>>[0];

async function setup() {
  const { result } = await renderHook(() => useHideTabBarOnScroll());
  return async (y: number, contentHeight?: number) => {
    await act(async () => result.current(scrollEvent(y, contentHeight)));
    return useTabBarVisibilityStore.getState().hidden;
  };
}

describe('useHideTabBarOnScroll', () => {
  beforeEach(() => useTabBarVisibilityStore.setState({ hidden: false }));

  it('hides going down and shows going up', async () => {
    const scrollTo = await setup();
    expect(await scrollTo(10)).toBe(false);
    expect(await scrollTo(100)).toBe(true);
    expect(await scrollTo(90)).toBe(true);
    expect(await scrollTo(50)).toBe(false);
  });

  it('shows at the top', async () => {
    const scrollTo = await setup();
    await scrollTo(100);
    expect(await scrollTo(0)).toBe(false);
  });

  it('ignores the offset moving at the end of the page', async () => {
    const scrollTo = await setup();
    await scrollTo(1290);
    // The page grew as the bar left, so the offset is pulled back to the end.
    expect(await scrollTo(1190, 1890)).toBe(true);
  });

  it('keeps the bar on a short page', async () => {
    const scrollTo = await setup();
    expect(await scrollTo(100, 850)).toBe(false);
  });
});

describe('useShowTabBarOnChange', () => {
  it('brings the bar back when the view changes', async () => {
    const { rerender } = await renderHook(
      ({ view }: { view: string }) => useShowTabBarOnChange(view),
      { initialProps: { view: 'list' } }
    );
    await act(async () => useTabBarVisibilityStore.setState({ hidden: true }));
    await rerender({ view: 'offline' });
    expect(useTabBarVisibilityStore.getState().hidden).toBe(false);
  });
});
