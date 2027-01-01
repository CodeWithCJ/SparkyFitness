import React, { useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
} from 'react-native-reanimated';
import { useScreenReaderEnabled } from '../hooks/useScreenReaderEnabled';
import { useTabBarVisibilityStore } from '../stores/tabBarVisibilityStore';

/**
 * Default height of DateNavigator at standard font scale (16 top + 44 minHeight
 * + 20 bottom). Used until `onLayout` measures the actual height (e.g. stacked
 * large-text layouts) so initial content padding avoids a 1-frame jump.
 */
export const DEFAULT_HIDEABLE_HEADER_HEIGHT = 80;

/**
 * Renders a tab screen's title row as an absolute GPU-translated overlay above
 * the scrollable content rather than collapsing flex height (`marginTop`).
 * Keeping the sibling `ScrollView`'s top edge stationary avoids Android's
 * view-local touch feedback loop (`deltaY = mLastMotionY - ev.getY()`), where
 * shrinking a header above a `ScrollView` injects backwards scroll deltas on
 * slow drags (#4797).
 *
 * When `header` is non-null, the status bar keeps its own fixed room above the
 * content container so scrolled cards and the sliding header clip cleanly below
 * it. Keeping `<HideableHeader>` mounted around `children` even while `header`
 * is `null` preserves the child `ScrollView`'s mount identity and scroll offset.
 */
export default function HideableHeader({
  header,
  onHeightChange,
  children,
}: {
  header: React.ReactNode | null;
  onHeightChange?: (height: number) => void;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const scrolledAway = useTabBarVisibilityStore((s) => s.hidden);
  const screenReader = useScreenReaderEnabled();
  const reducedMotion = useReducedMotion();
  const hidden = scrolledAway && !screenReader;
  const [height, setHeight] = useState(DEFAULT_HIDEABLE_HEADER_HEIGHT);
  const hasHeader = header != null;

  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: withTiming(hidden ? -height : 0, {
          duration: reducedMotion ? 0 : 200,
        }),
      },
    ],
  }));

  const handleLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    if (next > 0 && Math.abs(next - height) > 0.5) {
      setHeight(next);
      onHeightChange?.(next);
    }
  };

  return (
    <View className="flex-1 bg-background">
      {hasHeader ? (
        <View style={{ height: insets.top }} className="bg-background" />
      ) : null}
      <View className="flex-1">
        {children}
        {hasHeader ? (
          <View
            testID="hideable-header-overlay"
            pointerEvents={hidden ? 'none' : 'box-none'}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              overflow: 'hidden',
              zIndex: 10,
            }}
          >
            <Animated.View
              testID="hideable-header-animated"
              style={style}
              accessibilityElementsHidden={hidden}
              importantForAccessibility={
                hidden ? 'no-hide-descendants' : 'auto'
              }
            >
              <View
                testID="hideable-header-content"
                collapsable={false}
                className="bg-background"
                onLayout={handleLayout}
              >
                {header}
              </View>
            </Animated.View>
          </View>
        ) : null}
      </View>
    </View>
  );
}
