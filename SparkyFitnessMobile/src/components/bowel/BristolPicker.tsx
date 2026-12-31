import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import {
  BRISTOL_SEVERITY,
  BRISTOL_TYPES,
  type BristolType,
} from '@workspace/shared';
import {
  bowelTypeTitle,
  bristolDescription,
  bristolMeaning,
} from '../../utils/bowel';
import { BristolDrawing } from './BristolDrawing';
import { formatLocalizedNumber } from '../../localization';

const SEVERITY_TEXT = {
  normal: 'text-icon-success',
  mild: 'text-icon-warning',
  severe: 'text-icon-danger',
};

interface Props {
  value: number | null;
  onPick: (type: BristolType) => void;
  disabled?: boolean;
}

/** The seven Bristol types as buttons, one below another. */
export const BristolPicker: React.FC<Props> = ({ value, onPick, disabled }) => {
  const { t } = useTranslation();
  return (
    <View className="gap-2">
      {BRISTOL_TYPES.map((type) => {
        const selected = value === type;
        return (
          <Pressable
            key={type}
            onPress={() => onPick(type)}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            accessibilityLabel={`${bowelTypeTitle(type, t)}, ${bristolMeaning(type, t)}`}
            testID={`bristol-${type}`}
            className={`flex-row items-center gap-3 rounded-xl border p-2 ${
              selected
                ? 'bg-accent-primary/15 border-accent-primary'
                : 'bg-surface border-border-subtle'
            } ${disabled ? 'opacity-50' : ''}`}
          >
            <BristolDrawing type={type} width={88} />
            <Text className="text-xl font-bold text-text-primary">
              {formatLocalizedNumber(type)}
            </Text>
            <View className="flex-1">
              <Text className="text-sm text-text-secondary">
                {bristolDescription(type, t)}
              </Text>
              <Text
                className={`text-sm font-semibold ${
                  SEVERITY_TEXT[BRISTOL_SEVERITY[type]]
                }`}
              >
                {bristolMeaning(type, t)}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
};
