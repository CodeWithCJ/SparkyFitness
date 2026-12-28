import { useEffect, useState } from 'react';
import { useScreenReaderEnabled } from './useScreenReaderEnabled';
import { useTabBarVisibilityStore } from '../stores/tabBarVisibilityStore';

/** Long enough for the native bar to grow back before shrinking is allowed again. */
const EXPAND_MS = 400;

/**
 * `minimizeBehavior` for the Liquid Glass tab bar. iOS shrinks it going down,
 * but by itself only grows it back at the top, so on a scroll up it is switched
 * to 'never' for a moment. It has to be back on 'onScrollDown' before the next
 * swipe starts, or iOS ignores that swipe.
 */
export function useNativeTabBarMinimize(): 'onScrollDown' | 'never' {
  const [expanding, setExpanding] = useState(false);
  const screenReader = useScreenReaderEnabled();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = useTabBarVisibilityStore.subscribe(
      (state, previous) => {
        if (state.hidden === previous.hidden) return;
        clearTimeout(timer);
        setExpanding(!state.hidden);
        if (!state.hidden) {
          timer = setTimeout(() => setExpanding(false), EXPAND_MS);
        }
      }
    );
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  return expanding || screenReader ? 'never' : 'onScrollDown';
}
