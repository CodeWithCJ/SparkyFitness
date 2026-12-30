import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { weekdayLabel } from '../utils/weekdayLabel';

interface WeekdayPickerProps {
  /** The chosen weekdays, 0 = Sunday. */
  days: readonly number[];
  onToggle: (day: number) => void;
}

/** One round button per weekday, any number of which can be on. */
const WeekdayPicker: React.FC<WeekdayPickerProps> = ({ days, onToggle }) => (
  <View className="flex-row justify-between mt-2">
    {Array.from({ length: 7 }, (_, day) => {
      const on = days.includes(day);
      return (
        <TouchableOpacity
          key={day}
          accessibilityRole="button"
          accessibilityLabel={weekdayLabel(day, 'long')}
          accessibilityState={{ selected: on }}
          onPress={() => onToggle(day)}
          className={`w-10 h-10 rounded-full items-center justify-center ${
            on ? 'bg-accent-primary' : 'bg-raised border border-border-subtle'
          }`}
        >
          <Text
            className={`text-xs ${
              on ? 'text-white font-bold' : 'text-text-muted font-semibold'
            }`}
          >
            {weekdayLabel(day, 'narrow')}
          </Text>
        </TouchableOpacity>
      );
    })}
  </View>
);

export default WeekdayPicker;
