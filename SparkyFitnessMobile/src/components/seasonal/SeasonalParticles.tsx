import { useEffect } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import {
  SEASONAL_PARTICLES,
  SEASONAL_PARTICLES_NARROW,
  type Season,
  type SeasonalParticle,
} from '@workspace/shared';
import { SeasonalShape } from './SeasonalShapes';

const SIZES = [13, 19, 26] as const;
const WIDE_WIDTH = 768;
const EDGE = 24;

function Particle({
  particle,
  season,
  color,
  height,
}: {
  particle: SeasonalParticle;
  season: Season;
  color: string;
  height: number;
}) {
  // One pass of the screen, repeated; the offset spreads them down it.
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withRepeat(
      withTiming(1, {
        duration: particle.fallSeconds * 1000,
        easing: Easing.linear,
      }),
      -1
    );
    return () => cancelAnimation(progress);
  }, [particle.fallSeconds, progress]);

  const animatedStyle = useAnimatedStyle(() => {
    const t = (progress.value + particle.offset) % 1;
    return {
      transform: [
        { translateY: t * (height + EDGE * 2) - EDGE },
        { translateX: Math.sin(t * Math.PI * 6) * particle.sway },
        { rotate: `${t * 360}deg` },
      ],
    };
  });

  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          top: 0,
          left: `${particle.x}%`,
          opacity: particle.opacity,
        },
        animatedStyle,
      ]}
    >
      <SeasonalShape
        season={season}
        size={SIZES[particle.size]}
        color={color}
      />
    </Animated.View>
  );
}

/** Snow or sparkles falling over the app. It never takes a touch. */
export function SeasonalParticles({
  season,
  color,
}: {
  season: Season;
  color: string;
}) {
  const { width, height } = useWindowDimensions();
  const particles =
    width >= WIDE_WIDTH
      ? SEASONAL_PARTICLES
      : SEASONAL_PARTICLES.slice(0, SEASONAL_PARTICLES_NARROW);
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="seasonal-particles"
    >
      {particles.map((particle, index) => (
        <Particle
          key={index}
          particle={particle}
          season={season}
          color={color}
          height={height}
        />
      ))}
    </View>
  );
}
