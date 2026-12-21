import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  FOOD_UNIT_NAME_MAX,
  type FoodUnitNameProblem,
} from '@workspace/shared';
import { DECIMAL_INPUT_REGEX } from '../utils/numericInput';
import FormInput from './FormInput';

/** Why a typed unit name cannot be saved, or null while the field is empty. */
export function foodUnitNameError(
  reason: FoodUnitNameProblem,
  t: TFunction
): string | null {
  switch (reason) {
    case 'long':
      return t('foodForm.portions.errors.long', {
        defaultValue: 'Use {{max}} characters or fewer.',
        max: FOOD_UNIT_NAME_MAX,
      });
    case 'duplicate':
      return t('foodForm.portions.errors.duplicate', {
        defaultValue: 'This food already has that unit.',
      });
    case 'chars':
      return t('foodForm.portions.errors.chars', {
        defaultValue: "Don't use parentheses.",
      });
    case 'empty':
      return null;
  }
}

interface NamedPortionFieldsProps {
  /** Omit with `onNameChange` when the name is already chosen. */
  name?: string;
  onNameChange?: (name: string) => void;
  amount: string;
  onAmountChange: (amount: string) => void;
  /** Text before the amount, e.g. "1 portion =". */
  equalsLabel: string;
  /** Unit the amount is entered in. */
  unitLabel: string;
  error?: string | null;
  disabled?: boolean;
  autoFocusAmount?: boolean;
}

/** The "name, 1 unit = N g" inputs shared by named portions and typed units. */
export default function NamedPortionFields({
  name,
  onNameChange,
  amount,
  onAmountChange,
  equalsLabel,
  unitLabel,
  error,
  disabled = false,
  autoFocusAmount = false,
}: NamedPortionFieldsProps) {
  const { t } = useTranslation();
  return (
    <View className="gap-2">
      {onNameChange ? (
        <FormInput
          accessibilityLabel={t('foodForm.portions.name', {
            defaultValue: 'Portion name',
          })}
          placeholder={t('foodForm.portions.namePlaceholder', {
            defaultValue: 'e.g. packet',
          })}
          value={name}
          onChangeText={onNameChange}
          editable={!disabled}
        />
      ) : null}
      <View className="flex-row items-center gap-2">
        <Text className="text-text-primary shrink">{equalsLabel}</Text>
        <FormInput
          className="flex-1"
          accessibilityLabel={t('foodForm.portions.amount', {
            defaultValue: 'Portion amount',
          })}
          placeholder="0"
          keyboardType="decimal-pad"
          value={amount}
          onChangeText={(value) => {
            if (DECIMAL_INPUT_REGEX.test(value)) onAmountChange(value);
          }}
          editable={!disabled}
          autoFocus={autoFocusAmount}
        />
        <Text className="text-text-primary">{unitLabel}</Text>
      </View>
      {error ? (
        <Text
          accessibilityRole="alert"
          className="text-text-danger-subtle text-sm"
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}
