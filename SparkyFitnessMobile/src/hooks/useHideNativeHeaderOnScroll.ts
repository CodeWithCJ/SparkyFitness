import { useCallback, useRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { setHidesBarsOnSwipe } from '../../modules/side-bar-metrics';
import { useScreenReaderEnabled } from './useScreenReaderEnabled';

/**
 * For a tab screen with a native iOS header: the header leaves while the page is
 * swiped down and returns on a swipe up. It is shown again whenever the screen
 * is focused or `view` changes.
 */
export function useHideNativeHeaderOnScroll({
  active,
  enabled,
  view,
}: {
  /** The screen has a native header of its own. */
  active: boolean;
  /** False while the header holds controls that must stay on screen. */
  enabled: boolean;
  view: string;
}) {
  const screenReader = useScreenReaderEnabled();
  const applied = useRef(false);

  useFocusEffect(
    useCallback(() => {
      // A new view starts with its header showing.
      void view;
      // Going inactive (a side bar layout) has to undo what was set before.
      if (!active && !applied.current) return;
      applied.current = active;
      setHidesBarsOnSwipe(active && enabled && !screenReader);
    }, [active, enabled, screenReader, view])
  );
}
