import { useCallback, useEffect, useRef } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { useTabBarVisibilityStore } from '../stores/tabBarVisibilityStore';

/** How far a scroll has to travel one way before the bar moves. */
const TRAVEL = 24;
/** Shorter pages keep the bar. Must stay above the bar's own height, or hiding it
 * would leave nothing to scroll and show it again. */
const MIN_SCROLLABLE = 200;

/** `onScroll` for a tab screen: hides the tab bar going down, shows it going up. */
export function useHideTabBarOnScroll() {
  const lastY = useRef(0);
  const travel = useRef(0);

  return useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const y = contentOffset.y;
    const dy = y - lastY.current;
    lastY.current = y;
    const { hidden, setHidden } = useTabBarVisibilityStore.getState();

    if (y <= 0) {
      travel.current = 0;
      if (hidden) setHidden(false);
      return;
    }
    const maxY = contentSize.height - layoutMeasurement.height;
    // At the end the offset moves by itself: the bounce, and the page growing
    // as the bar goes away.
    if (y >= maxY - 1) return;

    travel.current = dy > 0 === travel.current > 0 ? travel.current + dy : dy;
    if (travel.current > TRAVEL && !hidden && maxY > MIN_SCROLLABLE) {
      setHidden(true);
    } else if (travel.current < -TRAVEL && hidden) {
      setHidden(false);
    }
  }, []);
}

/** Shows the bar again when `view` changes: the new page may have no handler, or
 * be too short to scroll the bar back. */
export function useShowTabBarOnChange(view: string) {
  useEffect(() => {
    useTabBarVisibilityStore.getState().setHidden(false);
  }, [view]);
}
