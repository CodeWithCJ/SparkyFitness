import { useTranslation } from 'react-i18next';
import {
  gymMachineTitle,
  ownEquipmentText,
  presetEquipmentFromValue,
  presetEquipmentValue,
  splitGymMachines,
  type PresetEquipment,
} from '@workspace/shared';
import {
  UnitCombobox,
  type UnitComboboxGroup,
} from '@/components/UnitCombobox';

export interface PresetEquipmentOption {
  id: string;
  kind?: string;
  name: string;
  label?: string | null;
}

interface PresetEquipmentPickerProps {
  id: string;
  /** The person's machines and fixed weights. */
  options: readonly PresetEquipmentOption[];
  value: PresetEquipment;
  /** Names the linked machine while the list is still loading. */
  linkedMachine?: PresetEquipmentOption | null;
  onChange: (choice: PresetEquipment) => void;
}

/**
 * What a preset exercise is done with: one of the person's machines, one of
 * their sets of fixed weights, or their own text typed into the search.
 */
export const PresetEquipmentPicker = ({
  id,
  options,
  value,
  linkedMachine,
  onChange,
}: PresetEquipmentPickerProps) => {
  const { t } = useTranslation();
  const { machines, fixedWeights } = splitGymMachines(options);
  const none = t('exercises.presetEquipment.none', 'No equipment');
  const selected = presetEquipmentValue(value);
  const items = (list: readonly PresetEquipmentOption[]) =>
    list.map((option) => ({
      value: presetEquipmentValue({ machineId: option.id, text: null }),
      label: gymMachineTitle(option),
    }));
  const groups: UnitComboboxGroup[] = [
    {
      items: [
        {
          value: presetEquipmentValue({ machineId: null, text: null }),
          label: none,
        },
      ],
    },
    { label: t('machines.title', 'Machines'), items: items(machines) },
    {
      label: t('fixedWeights.title', 'Fixed weights'),
      items: items(fixedWeights),
    },
    {
      label: t('exercises.presetEquipment.ownText', 'Own text'),
      items:
        value.machineId == null && value.text
          ? [{ value: selected, label: value.text }]
          : [],
    },
  ];
  const listed = groups.flatMap((group) => group.items.map((i) => i.label));
  const shownMachine =
    options.find((option) => option.id === value.machineId) ??
    (linkedMachine?.id === value.machineId ? linkedMachine : null);

  return (
    <UnitCombobox
      id={id}
      className="h-8 px-2 py-1 text-xs"
      value={selected}
      groups={groups}
      triggerContent={
        value.machineId != null && shownMachine
          ? gymMachineTitle(shownMachine)
          : (value.text ?? none)
      }
      placeholder={t(
        'exercises.presetEquipment.search',
        'Search or type your own'
      )}
      createNameFor={(query) => ownEquipmentText(query, listed)}
      onSelect={(next) => onChange(presetEquipmentFromValue(next))}
      onCreate={(text) => onChange({ machineId: null, text })}
    />
  );
};
