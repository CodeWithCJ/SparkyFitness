import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { gymMachineTitle, inventoryConfigFrom } from '@workspace/shared';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  usePlateInventory,
  usePlateMachines,
} from '@/hooks/PlateInventory/usePlateInventory';
import type { EquipmentLinkChoice } from '@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks';
import {
  barLabel,
  formatPlateWeight,
} from '@/components/PlateCalculator/plateFormat';

interface ExerciseEquipmentLinkFieldProps {
  id: string;
  value: EquipmentLinkChoice;
  onChange: (value: EquipmentLinkChoice) => void;
}

/**
 * The exercise form row for the bar or plate-loaded machine the plate
 * calculator loads for this exercise. Hidden while acting on someone's
 * behalf: the bars and the links are the owner's own.
 */
export const ExerciseEquipmentLinkField = ({
  id,
  value,
  onChange,
}: ExerciseEquipmentLinkFieldProps) => {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const { weightUnit } = usePreferences();
  const { data: stored } = usePlateInventory();
  const machines = usePlateMachines();
  // Until plates are saved, the standard bars of the person's unit are shown.
  const inventory = useMemo(
    () => inventoryConfigFrom(stored, weightUnit === 'kg' ? 'kg' : 'lbs'),
    [stored, weightUnit]
  );
  const plateMachines = (machines ?? []).filter((m) => m.plate_loaded);
  if (isActingOnBehalf) return null;

  // A saved choice whose bar or machine is gone reads as automatic.
  const known =
    value === 'automatic' ||
    inventory.bars.some((bar) => value === `bar:${bar.id}`) ||
    plateMachines.some((machine) => value === `machine:${machine.id}`);

  return (
    <div className="grid grid-cols-4 items-start gap-4">
      <Label htmlFor={id} className="text-right mt-2">
        {t('exercise.equipmentLink.label', 'Bar or machine')}
      </Label>
      <div className="col-span-3 space-y-1">
        <Select
          value={known ? value : 'automatic'}
          onValueChange={(next) => onChange(next as EquipmentLinkChoice)}
        >
          <SelectTrigger id={id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="automatic">
              {t('exercise.equipmentLink.automatic', 'Automatic')}
            </SelectItem>
            {inventory.bars.map((bar) => (
              <SelectItem key={bar.id} value={`bar:${bar.id}`}>
                {barLabel(t, bar)} · {formatPlateWeight(bar.weight)}{' '}
                {inventory.unit}
              </SelectItem>
            ))}
            {plateMachines.map((machine) => (
              <SelectItem key={machine.id} value={`machine:${machine.id}`}>
                {gymMachineTitle(machine)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {t(
            'exercise.equipmentLink.hint',
            'The plate calculator loads this for the exercise. Automatic picks a bar from the equipment.'
          )}
        </p>
      </div>
    </div>
  );
};
