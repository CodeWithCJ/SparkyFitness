import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
} from 'react-native-reanimated';
import { useActiveWorkoutBarPadding } from './ActiveWorkoutBar';
import { useTabBarVisibilityStore } from '../stores/tabBarVisibilityStore';

/** The raised Add button sticks out this far above the bar. */
const ADD_BUTTON_OVERHANG = 20;

function useScreenReaderEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setEnabled);
    const subscription = AccessibilityInfo.addEventListener(
      'screenReaderChanged',
      setEnabled
    );
    return () => subscription.remove();
  }, []);
  return enabled;
}

/**
 * Slides the bottom bar off the screen and gives its space to the page. It
 * stays put for screen readers and while a workout or recording bar is in it.
 */
export default function HideableTabBar({
  children,
}: {
  children: React.ReactNode;
}) {
  const scrolledAway = useTabBarVisibilityStore((s) => s.hidden);
  const workoutBarShowing = useActiveWorkoutBarPadding() > 0;
  const screenReader = useScreenReaderEnabled();
  const reducedMotion = useReducedMotion();
  const hidden = scrolledAway && !workoutBarShowing && !screenReader;
  const [height, setHeight] = useState(0);

  const style = useAnimatedStyle(() => ({
    marginBottom: withTiming(hidden ? -(height + ADD_BUTTON_OVERHANG) : 0, {
      duration: reducedMotion ? 0 : 200,
    }),
  }));

  return (
    <Animated.View style={style}>
      <View
        collapsable={false}
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
      >
        {children}
      </View>
    </Animated.View>
  );
}
