import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import {
  SEASONAL_FIREWORK_SPARKS,
  SEASONAL_FIREWORKS,
  type SeasonalFirework,
} from '@workspace/shared';

const SPARK = 6;
// Fractions of one period: the sparks open, then fall and fade, then wait.
const OPEN = 0.3;
const GONE = 0.45;
const DROP = 14;

function Spark({
  progress,
  dx,
  dy,
  color,
}: {
  progress: SharedValue<number>;
  dx: number;
  dy: number;
  color: string;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const t = progress.value;
    const open = Math.min(t / OPEN, 1);
    const reach = 1 - (1 - open) * (1 - open);
    const fade = Math.min(Math.max((t - OPEN) / (GONE - OPEN), 0), 1);
    return {
      opacity: t === 0 ? 0 : 1 - fade,
      transform: [
        { translateX: dx * reach },
        { translateY: dy * reach + DROP * fade },
      ],
    };
  });
  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          width: SPARK,
          height: SPARK,
          borderRadius: SPARK / 2,
          backgroundColor: color,
        },
        animatedStyle,
      ]}
    />
  );
}

function Burst({ firework }: { firework: SeasonalFirework }) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withDelay(
      firework.delaySeconds * 1000,
      withRepeat(
        withTiming(1, {
          duration: firework.periodSeconds * 1000,
          easing: Easing.linear,
        }),
        -1
      )
    );
    return () => cancelAnimation(progress);
  }, [firework.delaySeconds, firework.periodSeconds, progress]);

  return (
    <View
      style={{
        position: 'absolute',
        left: `${firework.x}%`,
        top: `${firework.y}%`,
      }}
    >
      {Array.from({ length: SEASONAL_FIREWORK_SPARKS }, (_, spark) => {
        const angle = (spark / SEASONAL_FIREWORK_SPARKS) * Math.PI * 2;
        return (
          <Spark
            key={spark}
            progress={progress}
            dx={Math.cos(angle) * firework.radius}
            dy={Math.sin(angle) * firework.radius}
            color={firework.color}
          />
        );
      })}
    </View>
  );
}

/** New Year bursts. They never take a touch. */
export function SeasonalFireworks() {
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="seasonal-fireworks"
    >
      {SEASONAL_FIREWORKS.map((firework, index) => (
        <Burst key={index} firework={firework} />
      ))}
    </View>
  );
}
