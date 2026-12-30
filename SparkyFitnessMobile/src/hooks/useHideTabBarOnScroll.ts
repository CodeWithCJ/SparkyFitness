import { useCallback, useEffect, useRef } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { useTabBarVisibilityStore } from '../stores/tabBarVisibilityStore';

/** How far a scroll has to travel one way before the bar moves. */
const TRAVEL = 24;
/** Shorter pages keep the bar. Must stay above the bar's own height, or hiding it
 * would leave nothing to scroll and show it again. */
const MIN_SCROLLABLE = 200;

/**
 * `onScroll` for a tab screen: hides the tab bar going down, shows it going up.
 *
 * Screens with an overlaid `HideableHeader` pass its height as `minHideOffset`
 * so the header stays visible while the top content padding is still in view.
 */
export function useHideTabBarOnScroll(minHideOffset = 0) {
  const lastY = useRef(0);
  const travel = useRef(0);

  return useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      const y = contentOffset.y;
      const dy = y - lastY.current;
      lastY.current = y;
      const { hidden, setHidden } = useTabBarVisibilityStore.getState();

      const safeMinHideOffset = Math.max(0, minHideOffset);
      const topRevealOffset = Math.max(0, safeMinHideOffset - TRAVEL);

      if (y <= 0) {
        travel.current = 0;
        if (hidden) setHidden(false);
        return;
      }
      const maxY = contentSize.height - layoutMeasurement.height;
      // At the end the offset moves by itself: the bounce, and the page growing
      // as the bar goes away. Check this before topRevealOffset so a clamped
      // offset under a tall header does not immediately reveal the bar again.
      if (y >= maxY - 1) {
        travel.current = 0;
        return;
      }
      if (hidden && y <= topRevealOffset) {
        travel.current = 0;
        setHidden(false);
        return;
      }
      if (dy === 0) return;

      travel.current = dy > 0 === travel.current > 0 ? travel.current + dy : dy;
      if (
        travel.current > TRAVEL &&
        y > safeMinHideOffset &&
        !hidden &&
        maxY > MIN_SCROLLABLE
      ) {
        travel.current = 0;
        setHidden(true);
      } else if (travel.current < -TRAVEL && hidden) {
        travel.current = 0;
        setHidden(false);
      }
    },
    [minHideOffset]
  );
}

/** Shows the bar again when `view` changes: the new page may have no handler, or
 * be too short to scroll the bar back. */
export function useShowTabBarOnChange(view: string) {
  useEffect(() => {
    useTabBarVisibilityStore.getState().setHidden(false);
  }, [view]);
}
