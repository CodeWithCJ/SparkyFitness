import React from 'react';
import { View } from 'react-native';

/** A thin bar, 0 to 1. The numbers it draws are always written beside it. */
const ProgressLine: React.FC<{ fraction: number; color?: string }> = ({
  fraction,
  color,
}) => (
  <View className="h-1.5 w-full overflow-hidden rounded-full bg-progress-track">
    <View
      className="h-full rounded-full bg-accent-primary"
      style={{
        width: `${Math.min(1, Math.max(0, fraction)) * 100}%`,
        ...(color ? { backgroundColor: color } : {}),
      }}
    />
  </View>
);

export default ProgressLine;
