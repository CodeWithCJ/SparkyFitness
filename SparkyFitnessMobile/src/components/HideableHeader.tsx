import React, { useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
} from 'react-native-reanimated';
import { useScreenReaderEnabled } from '../hooks/useScreenReaderEnabled';
import { useTabBarVisibilityStore } from '../stores/tabBarVisibilityStore';

/**
 * A tab screen's own title row, which leaves with the tab bar as the page is
 * scrolled. The status bar keeps its room, so the child must not pad for it.
 */
export default function HideableHeader({
  children,
}: {
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const scrolledAway = useTabBarVisibilityStore((s) => s.hidden);
  const screenReader = useScreenReaderEnabled();
  const reducedMotion = useReducedMotion();
  const hidden = scrolledAway && !screenReader;
  const [height, setHeight] = useState(0);

  const style = useAnimatedStyle(() => ({
    marginTop: withTiming(hidden ? -height : 0, {
      duration: reducedMotion ? 0 : 200,
    }),
  }));

  return (
    <View style={{ paddingTop: insets.top }}>
      <View style={{ overflow: 'hidden' }}>
        <Animated.View style={style}>
          <View
            collapsable={false}
            onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
          >
            {children}
          </View>
        </Animated.View>
      </View>
    </View>
  );
}
