import React, { useMemo } from 'react';
import { calculatorInventoryForExerciseUnit } from '../utils/exerciseUnits';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import {
  calculatePlateLoad,
  plateCalcInputFor,
  plateCalcInputForMachine,
  barForExercise,
  type PlateLoad,
  type PlateLoadedMachineFields,
  type PlateUnit,
} from '@workspace/shared';
import { usePlateSetup } from '../hooks/usePlateInventory';
import { formatPlateWeight } from '../utils/plateFormat';

interface PlateBarGraphicProps {
  /** The set's weight in the person's weight unit, as shown. */
  targetWeight: number | null;
  weightUnit: PlateUnit;
  equipment?: readonly string[] | null;
  /** The workout preset's machine; a plate-loaded one replaces the bar. */
  machine?: PlateLoadedMachineFields | null;
  /** The exercise, for the bar or machine the person linked to it. */
  exerciseId?: string | null;
  /** The account's unit, when the exercise is switched to another (#4049). */
  preferredWeightUnit?: PlateUnit;
}

const PLATE_HEIGHT_MIN = 16;
const PLATE_HEIGHT_MAX = 30;

/** One side of the bar: the bar stub, then the plates from heaviest outwards. */
const PlateSide: React.FC<{ load: PlateLoad; barWeight: number }> = ({
  load,
  barWeight,
}) => {
  const heaviest = load.plates[0]?.weight ?? 1;
  return (
    <View className="flex-row items-center" accessible={false}>
      <View
        className="rounded-sm bg-text-muted items-center justify-center"
        style={{ height: 14, paddingHorizontal: 4 }}
      >
        <Text className="text-white" style={{ fontSize: 9 }}>
          {formatPlateWeight(barWeight)}
        </Text>
      </View>
      <View style={{ width: 4, height: 8 }} className="bg-text-muted" />
      {load.plates.flatMap((plate) =>
        Array.from({ length: plate.count }, (_, i) => (
          <View
            key={`${plate.weight}-${i}`}
            className="rounded-sm bg-accent-primary items-center justify-center mr-0.5"
            style={{
              height:
                PLATE_HEIGHT_MIN +
                (PLATE_HEIGHT_MAX - PLATE_HEIGHT_MIN) *
                  Math.min(1, plate.weight / heaviest),
              minWidth: 16,
              paddingHorizontal: 2,
            }}
          >
            <Text className="text-white font-semibold" style={{ fontSize: 10 }}>
              {formatPlateWeight(plate.weight)}
            </Text>
          </View>
        ))
      )}
      <View style={{ width: 4, height: 8 }} className="bg-text-muted" />
    </View>
  );
};

/**
 * The plate load for a set's weight on the person's own inventory, or null
 * until it is known (the standard preset is never passed off as theirs while
 * the first load settles or after it failed) and when no bar suits the
 * equipment.
 */
export function usePlateLoad(
  targetWeight: number | null,
  weightUnit: PlateUnit,
  equipment?: readonly string[] | null,
  presetMachine?: PlateLoadedMachineFields | null,
  exerciseId?: string | null,
  /** The account's unit, when the exercise is switched to another (#4049). */
  preferredWeightUnit?: PlateUnit
) {
  const {
    inventory: savedInventory,
    hasSaved,
    isLoading,
    isError,
    machine,
    link,
    equipmentLoading,
    equipmentFailed,
  } = usePlateSetup(weightUnit, presetMachine, exerciseId);
  // A switched exercise loads from the standard plates of its unit when the
  // saved plates are in the other one, keeping the bar remembered for it.
  const inventory = useMemo(
    () =>
      preferredWeightUnit == null
        ? savedInventory
        : calculatorInventoryForExerciseUnit(
            savedInventory,
            weightUnit,
            preferredWeightUnit,
            link
          ),
    [savedInventory, weightUnit, preferredWeightUnit, link]
  );
  const bar = machine ? null : barForExercise(equipment, link, inventory.bars);

  const result = useMemo(() => {
    if (targetWeight == null || targetWeight <= 0) return null;
    if (machine) {
      return calculatePlateLoad(
        plateCalcInputForMachine(inventory, machine, targetWeight, weightUnit)
      );
    }
    if (!bar) return null;
    return calculatePlateLoad(
      plateCalcInputFor(inventory, bar, targetWeight, weightUnit)
    );
  }, [inventory, bar, machine, targetWeight, weightUnit]);

  if ((isLoading || isError) && !hasSaved) return null;
  // Until the exercise's link is read, or while that read has failed, the bar
  // it names is unknown, so the automatic bar would show the wrong plates.
  if (equipmentLoading || equipmentFailed) return null;
  if (!result) return null;
  return { result, unit: inventory.unit, isMachine: machine != null };
}

/**
 * The plates for one side of the bar, drawn in the exercise header like the
 * bar itself. Only an exactly loadable weight is drawn; anything else shows
 * the nearest loadable weight below it, marked as not exact, never rounded.
 */
export default function PlateBarGraphic({
  targetWeight,
  weightUnit,
  equipment,
  machine,
  exerciseId,
  preferredWeightUnit,
}: PlateBarGraphicProps) {
  const { t } = useTranslation();
  const load = usePlateLoad(
    targetWeight,
    weightUnit,
    equipment,
    machine,
    exerciseId,
    preferredWeightUnit
  );
  if (!load) return null;
  const { result, unit, isMachine } = load;

  if (result.status === 'exact' && result.load) {
    return (
      <View
        accessible
        accessibilityLabel={
          isMachine
            ? t('plates.graphicLabelMachine', {
                defaultValue:
                  '{{perSide}} {{unit}} per horn on {{base}} {{unit}} starting weight',
                perSide: formatPlateWeight(result.load.perSideWeight),
                base: formatPlateWeight(result.barWeight),
                unit: unit,
              })
            : t('plates.graphicLabel', {
                defaultValue:
                  '{{perSide}} {{unit}} per side on a {{bar}} {{unit}} bar',
                perSide: formatPlateWeight(result.load.perSideWeight),
                bar: formatPlateWeight(result.barWeight),
                unit: unit,
              })
        }
      >
        <PlateSide load={result.load} barWeight={result.barWeight} />
      </View>
    );
  }

  if (result.status === 'inexact') {
    return (
      <Text
        className="text-sm text-text-muted"
        accessibilityLabel={t('plates.graphicNotExact', {
          defaultValue: 'Your plates cannot make exactly {{weight}} {{unit}}.',
          weight: formatPlateWeight(result.target),
          unit: unit,
        })}
      >
        {result.below
          ? t('plates.graphicNearest', {
              defaultValue: 'Plates: nearest {{weight}} {{unit}}',
              weight: formatPlateWeight(result.below.totalWeight),
              unit: unit,
            })
          : isMachine
            ? t('plates.graphicBelowBase', {
                defaultValue: 'Plates: lighter than the starting weight',
              })
            : t('plates.graphicBelowBar', {
                defaultValue: 'Plates: lighter than the bar',
              })}
      </Text>
    );
  }
  return null;
}
