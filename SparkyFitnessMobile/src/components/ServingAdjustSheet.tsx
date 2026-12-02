import { useTranslation } from 'react-i18next';
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { View, Text } from 'react-native';
import Button from './ui/Button';
import { useSheetBackdrop, useSheetEdgeInsets } from './ui/sheetChrome';
import {
  BottomSheetModal,
  BottomSheetView,
  BottomSheetTextInput,
} from '@gorhom/bottom-sheet';
import { useCSSVariable } from 'uniwind';
import StepperInput from './StepperInput';
import { useUpdateFoodEntry } from '../hooks/useUpdateFoodEntry';
import type { FoodEntry } from '../types/foodEntries';
import { formatServingUnit } from '../utils/foodDetails';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { energyUnitLabel, roundedEnergy } from '../utils/energyUnit';
import { DECIMAL_INPUT_REGEX, parseDecimalInput } from '../utils/numericInput';

export interface ServingAdjustSheetRef {
  present: (entry: FoodEntry) => void;
  dismiss: () => void;
}

interface ServingAdjustSheetProps {
  onViewEntry?: (entry: FoodEntry) => void;
}

const ServingAdjustSheet = forwardRef<
  ServingAdjustSheetRef,
  ServingAdjustSheetProps
>(({ onViewEntry }, ref) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const bottomSheetRef = useRef<BottomSheetModal>(null);
  const { topInset, sheetStyle } = useSheetEdgeInsets();
  const [entry, setEntry] = useState<FoodEntry | null>(null);
  const [quantityText, setQuantityText] = useState('0');
  const [surfaceBg, textMuted] = useCSSVariable([
    '--color-surface',
    '--color-text-muted',
  ]) as [string, string];

  const quantity = parseDecimalInput(quantityText) || 0;
  const totalCalories =
    entry && entry.serving_size > 0
      ? (entry.calories * quantity) / entry.serving_size
      : 0;

  const { updateEntry, isPending, invalidateCache } = useUpdateFoodEntry({
    entryId: entry?.id ?? '',
    entryDate: entry?.entry_date ?? '',
    onSuccess: () => {
      invalidateCache();
      bottomSheetRef.current?.dismiss();
    },
    // Kept on the phone: the day is re-read with the new amount on it.
    onKeptOnPhone: () => {
      invalidateCache();
      bottomSheetRef.current?.dismiss();
    },
  });

  useImperativeHandle(ref, () => ({
    present: (newEntry: FoodEntry) => {
      if (!newEntry.serving_size || newEntry.serving_size <= 0) return;
      setEntry(newEntry);
      setQuantityText(String(newEntry.quantity));
      bottomSheetRef.current?.present();
    },
    dismiss: () => {
      bottomSheetRef.current?.dismiss();
    },
  }));

  const formatQuantity = (value: number): string => {
    return value % 1 === 0 ? String(value) : value.toFixed(1);
  };

  const clampQuantity = () => {
    if (quantity <= 0) setQuantityText(formatQuantity(0.5));
  };

  const adjustQuantity = (delta: number) => {
    const step = (entry?.serving_size ?? 2) / 2;
    if (quantity <= 0) {
      if (delta > 0) setQuantityText(formatQuantity(step));
      return;
    }
    const boundary =
      delta > 0
        ? Math.ceil(quantity / step) * step
        : Math.floor(quantity / step) * step;
    const next = boundary !== quantity ? boundary : quantity + delta * step;
    setQuantityText(formatQuantity(Math.max(0.5, next)));
  };

  const updateQuantityText = (text: string) => {
    if (DECIMAL_INPUT_REGEX.test(text)) {
      setQuantityText(text);
    }
  };

  const handleDone = () => {
    if (!entry || quantity <= 0) return;
    if (quantity === entry.quantity) {
      bottomSheetRef.current?.dismiss();
      return;
    }
    updateEntry({ quantity });
  };

  const renderBackdrop = useSheetBackdrop();

  return (
    <BottomSheetModal
      ref={bottomSheetRef}
      topInset={topInset}
      style={sheetStyle}
      enableDynamicSizing
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustPan"
      backdropComponent={renderBackdrop}
      backgroundStyle={{ backgroundColor: surfaceBg }}
      handleIndicatorStyle={{ backgroundColor: textMuted }}
    >
      <BottomSheetView className="px-6 pb-safe-or-8">
        {entry && (
          <>
            {/* Header */}
            <View className="items-center mb-5">
              <Text
                className="text-text-primary text-lg font-semibold text-center"
                numberOfLines={2}
              >
                {entry.food_name ||
                  t('foodRow.unknownFood', { defaultValue: 'Unknown food' })}
              </Text>
              <Text className="text-text-secondary text-sm mt-1">
                {entry.serving_size} {formatServingUnit(entry.unit)} ={' '}
                {roundedEnergy(entry.calories, energyUnit)}{' '}
                {energyUnitLabel(energyUnit, t)}
              </Text>
            </View>

            {/* Quantity stepper */}
            <View className="items-center mb-5">
              <View className="flex-row items-center">
                <StepperInput
                  value={quantityText}
                  onChangeText={updateQuantityText}
                  onBlur={clampQuantity}
                  onDecrement={() => adjustQuantity(-1)}
                  onIncrement={() => adjustQuantity(1)}
                  InputComponent={BottomSheetTextInput}
                />
                <Text className="text-text-secondary text-lg ml-3">
                  {formatServingUnit(entry.unit)}
                </Text>
              </View>
            </View>

            {/* Calories */}
            <View className="items-center mb-6">
              <Text className="text-text-primary text-2xl font-semibold">
                {roundedEnergy(totalCalories, energyUnit)}{' '}
                {energyUnitLabel(energyUnit, t)}
              </Text>
            </View>

            {/* More link */}
            {/* {onViewEntry && (
              <TouchableOpacity
                onPress={() => {
                  bottomSheetRef.current?.dismiss();
                  onViewEntry(entry);
                }}
                className="items-center mb-4"
                activeOpacity={0.7}
              >
                <Text className="text-accent-primary text-sm font-medium">More</Text>
              </TouchableOpacity>
            )} */}

            {/* Done button */}
            <Button
              variant="primary"
              onPress={handleDone}
              disabled={isPending || quantity <= 0}
            >
              {isPending
                ? t('common.saving', { defaultValue: 'Saving…' })
                : t('common.done', { defaultValue: 'Done' })}
            </Button>
          </>
        )}
      </BottomSheetView>
    </BottomSheetModal>
  );
});

ServingAdjustSheet.displayName = 'ServingAdjustSheet';

export default ServingAdjustSheet;
