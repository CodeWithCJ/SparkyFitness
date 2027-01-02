import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, View } from 'react-native';
import type { GymResponse } from '@workspace/shared';

interface Props {
  gyms: readonly GymResponse[];
  gymId: string | null;
  onSelect: (gymId: string | null) => void;
}

/** One chip per gym, plus "No gym". */
const GymPicker: React.FC<Props> = ({ gyms, gymId, onSelect }) => {
  const { t } = useTranslation();
  const options = [
    ...gyms.map((gym) => ({ id: gym.id as string | null, name: gym.name })),
    { id: null, name: t('gyms.noGym', { defaultValue: 'No gym' }) },
  ];
  return (
    <View className="flex-row flex-wrap gap-2">
      {options.map((option) => {
        const selected = option.id === gymId;
        return (
          <TouchableOpacity
            key={option.id ?? 'none'}
            onPress={() => onSelect(option.id)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            className={`rounded-full px-4 py-2 ${selected ? 'bg-accent-fill' : 'bg-raised'}`}
          >
            <Text
              className={`text-sm font-semibold ${selected ? 'text-white' : 'text-text-primary'}`}
            >
              {option.name}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

export default GymPicker;
