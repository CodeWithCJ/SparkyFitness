import React from 'react';
import { View, Text } from 'react-native';

interface NutrientPillProps {
  label: string;
  consumed: number;
  goal?: number;
  unit?: string;
  fullWidth?: boolean;
  accentColor?: string;
  /** A short line under the value, such as grams added by exercise. */
  note?: string;
}

const NutrientPill: React.FC<NutrientPillProps> = ({
  label,
  consumed,
  goal,
  unit = 'g',
  fullWidth = false,
  accentColor,
  note,
}) => {
  return (
    <View
      className={`${fullWidth ? 'w-full' : 'w-[23%]'} bg-border rounded-xl px-1 py-2 items-center`}
    >
      <View className="flex-row items-center gap-1 mb-1 max-w-full">
        {accentColor ? (
          <View
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: accentColor }}
          />
        ) : null}
        <Text className="text-xs text-text-primary shrink" numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Text
        className="text-xs font-bold text-text-primary text-center"
        numberOfLines={1}
      >
        {goal && goal > 0
          ? `${Math.round(consumed)}${unit} / ${Math.round(goal)}${unit}`
          : `${Math.round(consumed)}${unit}`}
      </Text>
      {note ? (
        <Text
          className="text-[10px] text-text-muted text-center"
          numberOfLines={2}
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
};

export default NutrientPill;
