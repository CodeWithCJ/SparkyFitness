import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  gymMachineTitle,
  ownEquipmentText,
  presetEquipmentFromValue,
  presetEquipmentValue,
  splitGymMachines,
  type PresetEquipment,
} from '@workspace/shared';
import BottomSheetPicker, { type PickerSection } from './BottomSheetPicker';

interface EquipmentOption {
  id: string;
  kind?: string;
  name: string;
  label?: string | null;
}

interface Props {
  /** The person's machines and fixed weights. */
  options: readonly EquipmentOption[];
  value: PresetEquipment;
  onChange: (choice: PresetEquipment) => void;
}

/**
 * What a preset exercise is done with: one of the person's machines, one of
 * their sets of fixed weights, or their own text typed into the search.
 */
const PresetEquipmentPicker: React.FC<Props> = ({
  options,
  value,
  onChange,
}) => {
  const { t } = useTranslation();
  const { machines, fixedWeights } = splitGymMachines(options);
  const selected = presetEquipmentValue(value);
  const pickerOptions = (list: readonly EquipmentOption[]) =>
    list.map((option) => ({
      value: presetEquipmentValue({ machineId: option.id, text: null }),
      label: gymMachineTitle(option),
    }));
  const sections: PickerSection<string>[] = [
    {
      options: [
        {
          value: presetEquipmentValue({ machineId: null, text: null }),
          label: t('presetEquipment.none', { defaultValue: 'No equipment' }),
        },
      ],
    },
    {
      title: t('machines.title', { defaultValue: 'Machines' }),
      options: pickerOptions(machines),
    },
    {
      title: t('fixedWeights.title', { defaultValue: 'Fixed weights' }),
      options: pickerOptions(fixedWeights),
    },
    {
      title: t('presetEquipment.ownText', { defaultValue: 'Own text' }),
      options:
        value.machineId == null && value.text
          ? [{ value: selected, label: value.text }]
          : [],
    },
  ].filter((section) => section.options.length > 0);
  const listed = sections.flatMap((section) =>
    section.options.map((option) => option.label)
  );

  return (
    <BottomSheetPicker<string>
      value={selected}
      sections={sections}
      onSelect={(next) => onChange(presetEquipmentFromValue(next))}
      title={t('presetEquipment.label', { defaultValue: 'Equipment' })}
      searchPlaceholder={t('presetEquipment.search', {
        defaultValue: 'Search or type your own',
      })}
      createOption={(query) => {
        const text = ownEquipmentText(query, listed);
        return text == null
          ? null
          : {
              value: presetEquipmentValue({ machineId: null, text }),
              label: t('presetEquipment.useTyped', {
                defaultValue: 'Use "{{text}}"',
                text,
              }),
            };
      }}
    />
  );
};

export default PresetEquipmentPicker;
