import React, { useState, useEffect } from 'react';
import { View, Text } from 'react-native';
import Animated, {
  useSharedValue,
  useDerivedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { useIsFocused } from '@react-navigation/native';
import { useCSSVariable } from 'uniwind';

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
}) => {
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

  return (
    <View className={`${widthClassName} p-1`}>
      {/* The parent stretches each row. Let the header absorb spare height
          so wrapped labels, amounts and exercise notes keep both tracks level. */}
      <View className="grow">
        <View className="flex-row flex-wrap justify-between items-baseline gap-x-2 gap-y-0.5 mb-2">
          <Text
            className={
              compact
                ? 'max-w-full text-xs font-medium text-text-primary'
                : 'max-w-full text-sm font-medium text-text-primary'
            }
          >
            {label}
          </Text>
          <Text
            className={
              compact
                ? 'max-w-full text-right text-[11px] text-text-secondary'
                : 'max-w-full text-right text-xs text-text-secondary'
            }
            style={{ marginStart: 'auto' }}
          >
            {hasGoal
              ? `${Math.round(consumed)}${unit} / ${Math.round(goal)}${unit}`
              : `${Math.round(consumed)}${unit}`}
          </Text>
        </View>
        {note ? (
          <Text className="text-[10px] text-text-muted mb-1">{note}</Text>
        ) : null}
      </View>
      {hasGoal && (
        <>
          <View
            className="h-2"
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
          {barWidth > 0 && (
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              className="text-[10px] text-text-muted mt-1"
            >
              {Math.round(progress * 100)}% ·{' '}
              {(() => {
                const diff = goal - consumed;
                return diff > 0
                  ? `${Math.round(diff)}${unit} left`
                  : diff < 0
                    ? `${Math.round(Math.abs(diff))}${unit} over`
                    : 'met';
              })()}
            </Text>
          )}
        </>
      )}
    </View>
  );
};

export default MacroCard;
