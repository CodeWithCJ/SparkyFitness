import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import SegmentedControl from '../SegmentedControl';

type FastingChoice = 'unknown' | 'fasting' | 'not_fasting';

const toChoice = (value: boolean | null): FastingChoice =>
  value === null ? 'unknown' : value ? 'fasting' : 'not_fasting';

interface LabFastingPickerProps {
  value: boolean | null;
  onChange: (value: boolean | null) => void;
  label?: string;
  disabled?: boolean;
}

/**
 * Whether a sample was taken fasting. Three choices, because "not recorded"
 * is not "not fasting": a result saved before the flag existed has neither.
 */
const LabFastingPicker: React.FC<LabFastingPickerProps> = ({
  value,
  onChange,
  label,
  disabled,
}) => {
  const { t } = useTranslation();
  return (
    <View
      className="gap-1.5"
      pointerEvents={disabled ? 'none' : 'auto'}
      style={disabled ? { opacity: 0.5 } : undefined}
    >
      <Text className="text-text-secondary text-sm font-medium">
        {label ?? t('labs.fasting.label', { defaultValue: 'Taken fasting?' })}
      </Text>
      <SegmentedControl<FastingChoice>
        segments={[
          {
            key: 'unknown',
            label: t('labs.fasting.unknown', { defaultValue: 'Not recorded' }),
          },
          {
            key: 'fasting',
            label: t('labs.fasting.yes', { defaultValue: 'Fasting' }),
          },
          {
            key: 'not_fasting',
            label: t('labs.fasting.no', { defaultValue: 'Not fasting' }),
          },
        ]}
        activeKey={toChoice(value)}
        onSelect={(choice) =>
          onChange(
            choice === 'fasting'
              ? true
              : choice === 'not_fasting'
                ? false
                : null
          )
        }
      />
    </View>
  );
};

export default LabFastingPicker;
