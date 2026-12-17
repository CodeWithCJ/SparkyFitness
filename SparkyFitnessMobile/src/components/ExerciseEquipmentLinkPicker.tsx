import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import { gymMachineTitle, workoutWeightUnit } from '@workspace/shared';
import BottomSheetPicker from './BottomSheetPicker';
import Icon from './Icon';
import { usePreferences } from '../hooks/usePreferences';
import { usePlateInventory } from '../hooks/usePlateInventory';
import { useGymMachines } from '../hooks/useGymMachines';
import type { EquipmentLinkChoice } from '../hooks/useExerciseEquipmentLinks';
import { barLabel, formatPlateWeight } from '../utils/plateFormat';
import { plateUnitLabel } from '../utils/plateUnitLabel';

interface Props {
  value: EquipmentLinkChoice;
  onChange: (value: EquipmentLinkChoice) => void;
}

/**
 * The exercise form's "Bar or machine" field: which of the person's bars or
 * plate-loaded machines the plate calculator loads for the exercise.
 */
export default function ExerciseEquipmentLinkPicker({
  value,
  onChange,
}: Props) {
  const { t } = useTranslation();
  const textMuted = useCSSVariable('--color-text-muted') as string;
  const { preferences } = usePreferences();
  const { inventory } = usePlateInventory(
    workoutWeightUnit(preferences?.default_weight_unit)
  );
  const { machines } = useGymMachines();
  const unit = plateUnitLabel(t, inventory.unit);
  const automatic = t('exerciseForm.equipmentLink.automatic', {
    defaultValue: 'Automatic',
  });
  const options: { label: string; value: EquipmentLinkChoice }[] = [
    { label: automatic, value: 'automatic' },
    ...inventory.bars.map((bar) => ({
      label: `${barLabel(t, bar)} · ${formatPlateWeight(bar.weight)} ${unit}`,
      value: `bar:${bar.id}` as const,
    })),
    ...machines
      .filter((machine) => machine.plate_loaded)
      .map((machine) => ({
        label: gymMachineTitle(machine),
        value: `machine:${machine.id}` as const,
      })),
  ];
  // A saved choice whose bar or machine is gone reads as automatic.
  const shown = options.some((option) => option.value === value)
    ? value
    : 'automatic';
  const shownLabel =
    options.find((option) => option.value === shown)?.label ?? automatic;
  const label = t('exerciseForm.equipmentLink.label', {
    defaultValue: 'Bar or machine',
  });

  return (
    <View className="gap-1.5">
      <Text className="text-text-secondary text-sm font-medium">{label}</Text>
      <BottomSheetPicker<EquipmentLinkChoice>
        value={shown}
        options={options}
        onSelect={onChange}
        title={label}
        renderTrigger={({ onPress }) => (
          <TouchableOpacity
            onPress={onPress}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${shownLabel}`}
            className="bg-raised rounded-lg border border-border-subtle px-3 py-2.5 flex-row items-center justify-between"
            style={{ height: 44 }}
          >
            <Text className="text-text-primary" style={{ fontSize: 16 }}>
              {shownLabel}
            </Text>
            <Icon name="chevron-down" size={16} color={textMuted} />
          </TouchableOpacity>
        )}
      />
      <Text className="text-text-muted text-xs">
        {t('exerciseForm.equipmentLink.hint', {
          defaultValue:
            'The plate calculator loads this for the exercise. Automatic picks a bar from the equipment.',
        })}
      </Text>
    </View>
  );
}
