import React from 'react';
import { View } from 'react-native';

const DOT_SIZES = ['w-1.5 h-1.5', 'w-2.5 h-2.5', 'w-3.5 h-3.5'];

/** A dot that grows with the amount: 0 small, 2 large. */
export const AmountDot: React.FC<{ step: number }> = ({ step }) => (
  <View className="w-3.5 items-center">
    <View className={`rounded-full bg-text-secondary ${DOT_SIZES[step]}`} />
  </View>
);

const BAR_HEIGHTS = ['h-1.5', 'h-2.5', 'h-3.5'];

/** Bars filled up to the level; `max` is the strongest level. */
export const LevelBars: React.FC<{ level: number; max: number }> = ({
  level,
  max,
}) => (
  <View className="flex-row items-end gap-0.5">
    {BAR_HEIGHTS.slice(0, max).map((height, index) => (
      <View
        key={height}
        className={`w-1 rounded-sm bg-text-secondary ${height} ${
          index >= level ? 'opacity-25' : ''
        }`}
      />
    ))}
  </View>
);
