import React, { useState, useEffect } from 'react';
import { View, Text, Pressable } from 'react-native';
import Animated, {
  useSharedValue,
  useDerivedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { useIsFocused } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import {
  formatNutrientAmount,
  formatNutrientGoalProgress,
} from '../utils/nutrientLocalization';

interface MacroCardProps {
  label: string;
  consumed: number;
  goal?: number;
  color: string;
  overfillColor: string;
  unit?: string;
  /** A short line under the card, such as grams added by exercise. */
  note?: string;
  /** Shrinks label/value text and the bar height for use in denser layouts (e.g. a 3-up row). */
  compact?: boolean;
  /** Overrides the default 2-column `w-[48%]` container width. */
  widthClassName?: string;
  /** Makes the whole card a button. */
  onPress?: () => void;
  testID?: string;
}

const MacroCard: React.FC<MacroCardProps> = ({
  label,
  consumed,
  goal,
  color,
  overfillColor,
  unit = 'g',
  note,
  compact = false,
  widthClassName = 'w-[48%]',
  onPress,
  testID,
}) => {
  const { t } = useTranslation();
  const [barWidth, setBarWidth] = useState(0);
  const hasGoal = goal != null && goal > 0;
  const progress = hasGoal ? consumed / goal : 0;
  const barHeight = compact ? 6 : 8;
  const borderRadius = compact ? 3 : 4;
  const [trackColor] = useCSSVariable(['--color-progress-track']) as [string];

  const animatedProgress = useSharedValue(0);

  // Replay the 0 -> progress entrance animation while the screen is focused.
  // Driven by useIsFocused()+useEffect (rather than useFocusEffect) so the
  // shared-value write lives in a real effect that React's compiler can
  // optimize around.
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) return;
    animatedProgress.value = 0;
    animatedProgress.value = withTiming(progress, {
      duration: 500,
      easing: Easing.out(Easing.cubic),
    });
  }, [isFocused, progress, animatedProgress]);

  const fillWidth = useDerivedValue(() => {
    const p = animatedProgress.value;
    if (p <= 0 || barWidth <= 0) return 0;
    return p > 1 ? barWidth / p : barWidth * p;
  }, [barWidth]);

  const overflowX = useDerivedValue(() => {
    const p = animatedProgress.value;
    if (p <= 1 || barWidth <= 0) return barWidth;
    return barWidth / p + 2;
  }, [barWidth]);

  const overflowWidth = useDerivedValue(() => {
    const p = animatedProgress.value;
    if (p <= 1 || barWidth <= 0) return 0;
    const gapStart = barWidth / p + 2;
    return Math.max(0, barWidth - gapStart);
  }, [barWidth]);

  const fillStyle = useAnimatedStyle(() => ({
    width: fillWidth.value,
  }));

  const overflowStyle = useAnimatedStyle(() => ({
    left: overflowX.value,
    width: overflowWidth.value,
  }));

  const content = (
    <>
      <Text
        className={`mb-1 font-medium text-text-primary ${
          compact ? 'text-xs' : 'text-sm'
        }`}
      >
        {label}
      </Text>
      <View className="flex-row flex-wrap items-baseline gap-x-1 gap-y-0.5 mb-1">
        <Text
          className={`max-w-full text-text-secondary ${
            compact ? 'text-[11px]' : 'text-xs'
          }`}
        >
          {formatNutrientAmount(consumed)}
          {unit}
          {hasGoal && ` / ${formatNutrientAmount(goal)}${unit}`}
        </Text>
        {hasGoal && (
          <Text
            className="max-w-full text-right text-[10px] text-text-muted"
            style={{ marginStart: 'auto' }}
          >
            {formatNutrientGoalProgress(t, consumed, goal, unit)}
          </Text>
        )}
      </View>
      {note ? (
        <Text className="text-[10px] text-text-muted mb-1">{note}</Text>
      ) : null}
      {hasGoal && (
        // Stretching grid siblings share a bottom edge even when text wraps.
        <View
          className="h-2"
          style={{ marginTop: 'auto' }}
          testID="macro-progress-track"
          onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
        >
          {barWidth > 0 && (
            <View
              style={{
                width: barWidth,
                height: barHeight,
                borderRadius,
                overflow: 'hidden',
                backgroundColor: trackColor,
              }}
            >
              <Animated.View
                style={[
                  {
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    height: barHeight,
                    backgroundColor: color,
                  },
                  fillStyle,
                ]}
              />
              <Animated.View
                style={[
                  {
                    position: 'absolute',
                    top: 0,
                    height: barHeight,
                    backgroundColor: color,
                    opacity: 0.65,
                  },
                  overflowStyle,
                ]}
              />
            </View>
          )}
        </View>
      )}
    </>
  );

  if (!onPress) {
    return <View className={`${widthClassName} p-1`}>{content}</View>;
  }

  return (
    <Pressable
      className={`${widthClassName} p-1`}
      onPress={onPress}
      accessibilityRole="button"
      testID={testID}
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
    >
      {content}
    </Pressable>
  );
};

export default MacroCard;
