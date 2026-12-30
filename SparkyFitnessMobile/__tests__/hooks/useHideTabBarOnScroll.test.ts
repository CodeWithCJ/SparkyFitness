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

async function setup(minHideOffset?: number) {
  const { result } = await renderHook(() =>
    useHideTabBarOnScroll(minHideOffset)
  );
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

  it('waits past minHideOffset before hiding on slow scroll and avoids boundary wobble', async () => {
    const scrollTo = await setup(80);
    for (let y = 4; y <= 80; y += 4) {
      expect(await scrollTo(y)).toBe(false);
    }
    // Crossing past the header height hides once and stays hidden on a small upward wobble.
    expect(await scrollTo(84)).toBe(true);
    expect(await scrollTo(78)).toBe(true);
    // Continuing up past the reveal threshold brings the header and bar back cleanly.
    expect(await scrollTo(56)).toBe(false);
  });

  it('does not reset accumulated travel on zero-delta scroll events', async () => {
    const scrollTo = await setup();
    expect(await scrollTo(15)).toBe(false);
    expect(await scrollTo(15)).toBe(false);
    expect(await scrollTo(25)).toBe(true);
  });

  it('keeps the bar hidden when clamping at the end lands below topRevealOffset', async () => {
    const scrollTo = await setup(160);
    for (let y = 4; y <= 160; y += 4) {
      expect(await scrollTo(y, 905)).toBe(false);
    }
    // Pre-hide maxY = 905 - 700 = 205 > MIN_SCROLLABLE, so crossing 160 hides the bar.
    expect(await scrollTo(164, 905)).toBe(true);
    // Hiding the bottom bar shrinks maxY to 125 (<= topRevealOffset 136); the clamped
    // offset must stay hidden until the user scrolls upward away from the end.
    expect(await scrollTo(125, 825)).toBe(true);
    expect(await scrollTo(120, 825)).toBe(false);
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
