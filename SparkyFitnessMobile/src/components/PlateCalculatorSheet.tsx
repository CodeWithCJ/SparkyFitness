import { useMemo, useState } from 'react';
import { calculatorInventoryForExerciseUnit } from '../utils/exerciseUnits';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import {
  gymMachineTitle,
  barForExercise,
  calculatePlateLoad,
  machineBaseWeightIn,
  nextLoadableWeight,
  plateCalcInputFor,
  plateCalcInputForMachine,
  suggestBar,
  type PlateBar,
  type PlateCalcInput,
  type PlateLoadedMachineFields,
  type PlateUnit,
} from '@workspace/shared';
import { navigationRef } from './ActiveWorkoutBar';
import FocusPage, { FocusPageButton } from './FocusPage';
import Switch from './ui/Switch';
import Icon from './Icon';
import PlateBarDrawing from './PlateBarDrawing';
import { usePlateSetup } from '../hooks/usePlateInventory';
import { useGymMachines } from '../hooks/useGymMachines';
import { useSetExerciseEquipmentLinkMutation } from '../hooks/useExerciseEquipmentLinks';
import { barLabel, formatPlateWeight } from '../utils/plateFormat';
import { plateUnitLabel } from '../utils/plateUnitLabel';
import { useCSSVariable } from 'uniwind';

interface PlateCalculatorSheetProps {
  visible: boolean;
  onClose: () => void;
  /** The set's weight in the person's weight unit, as shown; null if blank. */
  targetWeight: number | null;
  weightUnit: PlateUnit;
  /** The account's unit, when this exercise was switched to another (#4049). */
  preferredWeightUnit?: PlateUnit;
  equipment?: readonly string[] | null;
  /**
   * The machine the exercise's workout preset links. A plate-loaded one is
   * loaded instead of a bar, and no other bar or machine is offered.
   */
  machine?: PlateLoadedMachineFields | null;
  /**
   * The exercise, for the bar or plate-loaded machine the person linked to
   * it and for "Remember for this exercise".
   */
  exerciseId?: string | null;
  /** Names the set under the target weight on the page. */
  exerciseName?: string;
  setNumber?: number;
  /**
   * Writes the adjusted target (in the person's weight unit) to the set the
   * page was opened for; the page then offers "Use … kg" when it differs.
   */
  onUseWeight?: (weight: number) => void;
}

/**
 * The plate calculator: a bottom sheet (`FocusPage variant="sheet"`, as the
 * workout menu) with the shared coloured bar drawing, bar chips and
 * loadable-weight stepping. Every
 * entry point (the focus plate strip, the set menu, the workout form) opens this
 * one design.
 */
export default function PlateCalculatorSheet({
  visible,
  onClose,
  targetWeight,
  weightUnit,
  preferredWeightUnit,
  equipment,
  machine: presetMachine,
  exerciseId,
  exerciseName,
  setNumber,
  onUseWeight,
}: PlateCalculatorSheetProps) {
  const { t } = useTranslation();
  const {
    inventory: savedInventory,
    isLoading: inventoryLoading,
    link,
    equipmentLoading,
  } = usePlateSetup(weightUnit, presetMachine, exerciseId);
  // A switched exercise (#4049) loads from the standard plates of its own unit
  // when the saved plates are in the other one, keeping the bar remembered for
  // it, as its warm-ups do.
  const inventory = useMemo(
    () =>
      calculatorInventoryForExerciseUnit(
        savedInventory,
        weightUnit,
        preferredWeightUnit ?? weightUnit,
        link
      ),
    [savedInventory, weightUnit, preferredWeightUnit, link]
  );
  const { machines } = useGymMachines();
  const saveLink = useSetExerciseEquipmentLinkMutation();
  const plateMachines = machines.filter((m) => m.plate_loaded);
  // The preset's plate-loaded machine decides; otherwise the person picks a
  // bar or plate-loaded machine, starting from the exercise's link.
  const fixedMachine = presetMachine?.plate_loaded ? presetMachine : null;
  const linkedMachine = link?.gym_machine_id
    ? (plateMachines.find((m) => m.id === link.gym_machine_id) ?? null)
    : null;
  const linkedKey = linkedMachine
    ? `machine:${linkedMachine.id}`
    : link?.bar_id && inventory.bars.some((b) => b.id === link.bar_id)
      ? `bar:${link.bar_id}`
      : null;
  const suggested = barForExercise(equipment, link, inventory.bars);
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  const selectedKey =
    chosenKey ?? linkedKey ?? (suggested ? `bar:${suggested.id}` : null);
  const pickedMachine = fixedMachine
    ? null
    : (plateMachines.find((m) => `machine:${m.id}` === selectedKey) ?? null);
  const machine: PlateLoadedMachineFields | null =
    fixedMachine ?? pickedMachine;
  // The page's − / + move the target to the next loadable weight. A step is
  // only valid for the target, the plates and the machine setup it was worked
  // out from, so a new target, a changed inventory (the saved one arriving) or
  // another machine setup (the machines arriving, or edited) drops it.
  const machineSetup = machine
    ? `${machine.name}|${machine.base_weight_kg ?? ''}|${machine.weight_horns ?? ''}`
    : null;
  const [adjustedWeight, setAdjustedWeight] = useState<number | null>(null);
  const [adjustedFrom, setAdjustedFrom] = useState({
    targetWeight,
    inventory,
    machineSetup,
  });
  if (
    adjustedFrom.targetWeight !== targetWeight ||
    adjustedFrom.inventory !== inventory ||
    adjustedFrom.machineSetup !== machineSetup
  ) {
    setAdjustedFrom({ targetWeight, inventory, machineSetup });
    setAdjustedWeight(null);
  }
  const shownTarget = adjustedWeight ?? targetWeight;
  // A plate-loaded machine is loaded on its horns instead of a bar.
  const bar: PlateBar | null = machine
    ? null
    : (inventory.bars.find((b) => `bar:${b.id}` === selectedKey) ??
      suggestBar(equipment, inventory.bars));
  const shownKey = pickedMachine
    ? `machine:${pickedMachine.id}`
    : !fixedMachine && bar
      ? `bar:${bar.id}`
      : null;
  // A bar of the other unit's standard set (a switched exercise) is not one
  // the person has, even when a saved bar shares its id, so it cannot be
  // remembered; the bar already remembered (kept in that set) can be cleared.
  const canRemember =
    exerciseId != null &&
    shownKey != null &&
    (pickedMachine != null ||
      (bar != null &&
        (inventory === savedInventory || bar.id === link?.bar_id)));
  const remembered = linkedKey != null && linkedKey === shownKey;
  const rememberLabel = t('plates.rememberForExercise', {
    defaultValue: 'Remember for this exercise',
  });
  const setRemembered = (on: boolean) => {
    if (!exerciseId) return;
    // Keep this bar or machine on screen; only the next opening changes.
    if (!on) setChosenKey(shownKey);
    const linkBody = !on
      ? null
      : pickedMachine
        ? { gym_machine_id: pickedMachine.id }
        : bar
          ? { bar_id: bar.id }
          : null;
    saveLink.mutate(
      { exerciseId, link: linkBody },
      {
        onError: () =>
          Toast.show({
            type: 'error',
            text1: t('plates.failedToSaveLink', {
              defaultValue:
                'Failed to save the bar or machine for this exercise.',
            }),
          }),
      }
    );
  };
  const inputFor = (target: number): PlateCalcInput | null =>
    machine
      ? plateCalcInputForMachine(inventory, machine, target, weightUnit)
      : bar
        ? plateCalcInputFor(inventory, bar, target, weightUnit)
        : null;

  // Memoized by the React Compiler.
  const resultInput = shownTarget == null ? null : inputFor(shownTarget);
  const result = resultInput ? calculatePlateLoad(resultInput) : null;

  const stepTo = (direction: 'up' | 'down') => {
    // Until the saved inventory has loaded the plates are the standard preset,
    // not necessarily the ones owned, and until the exercise's link has the
    // bar or machine may change, so no other weight is offered yet.
    if (inventoryLoading || equipmentLoading || shownTarget == null) {
      return null;
    }
    const input = inputFor(shownTarget);
    return input ? nextLoadableWeight(input, direction) : null;
  };
  const lighter = stepTo('down');
  const heavier = stepTo('up');

  const unit = inventory.unit;
  // Exact when loadable; otherwise the nearest loadable weight, never rounded
  // silently: the text below says it is not the target.
  const shown =
    result?.status === 'exact'
      ? result.load
      : (result?.below ?? result?.above ?? null);
  const unitLabel = plateUnitLabel(t, unit);
  // The target and the weights stepped to are in the person's weight unit,
  // which can differ from the inventory's.
  const targetUnitLabel = plateUnitLabel(t, weightUnit);
  const handleManage = () => {
    onClose();
    if (navigationRef?.isReady?.()) navigationRef.navigate('PlateInventory');
  };

  const eyebrow =
    'text-[13px] font-extrabold uppercase tracking-wider text-text-secondary';
  const perSide =
    result?.status === 'exact' && result.load
      ? result.load.plates
          .flatMap((plate) =>
            Array.from({ length: plate.count }, () =>
              formatPlateWeight(plate.weight)
            )
          )
          .join(' + ')
      : null;
  return (
    <FocusPage
      visible={visible}
      onClose={onClose}
      variant="sheet"
      title={t('plates.calculatorTitle', {
        defaultValue: 'Plate calculator',
      })}
      footer={
        onUseWeight != null && shownTarget != null ? (
          <FocusPageButton
            testID="plate-use-weight"
            variant="primary"
            label={t('plates.useWeight', {
              defaultValue: 'Use {{weight}} {{unit}}',
              weight: formatPlateWeight(shownTarget),
              unit: targetUnitLabel,
            })}
            onPress={() => onUseWeight(shownTarget)}
          />
        ) : undefined
      }
    >
      <View>
        <Text className={eyebrow}>
          {[
            t('plates.targetWeightLabel', { defaultValue: 'Target weight' }),
            exerciseName,
            exerciseName != null && setNumber != null
              ? t('plates.setNumber', {
                  defaultValue: 'set {{number}}',
                  number: setNumber,
                })
              : null,
          ]
            .filter((part) => part != null)
            .join(' · ')}
        </Text>
        {shownTarget != null ? (
          <View className="flex-row items-center justify-between">
            <Text
              testID="plate-target-weight"
              className="text-[44px] font-extrabold leading-[50px] text-text-primary"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {`${formatPlateWeight(shownTarget)} ${targetUnitLabel}`}
            </Text>
            <View className="flex-row gap-2.5">
              <StepButton
                label={t('plates.lighter', {
                  defaultValue: 'Previous weight',
                })}
                icon="remove"
                disabled={lighter == null}
                onPress={() => lighter != null && setAdjustedWeight(lighter)}
              />
              <StepButton
                label={t('plates.heavier', {
                  defaultValue: 'Next weight',
                })}
                icon="add"
                disabled={heavier == null}
                onPress={() => heavier != null && setAdjustedWeight(heavier)}
              />
            </View>
          </View>
        ) : (
          <Text className="text-[17px] text-text-secondary">
            {t('plates.enterWeight', {
              defaultValue: 'Enter a weight for the set first.',
            })}
          </Text>
        )}
      </View>

      {shown && (bar || machine) && (
        <View className="rounded-3xl bg-surface px-2 pb-3 pt-3.5">
          <Text className={`mb-1 text-center ${eyebrow}`}>
            {machine
              ? t('plates.oneHorn', {
                  defaultValue: 'One horn of {{machine}}',
                  machine: machine.name,
                })
              : t('plates.oneSide', { defaultValue: 'One side of the bar' })}
          </Text>
          <PlateBarDrawing
            testID="plate-calculator-drawing"
            load={shown}
            unit={unit}
            machine={machine != null}
          />
          {perSide != null && result?.status === 'exact' && result.load && (
            <Text className="mt-1 text-center text-[17px] font-bold text-text-primary">
              {machine
                ? t('plates.perHornSummary', {
                    defaultValue: '{{plates}} · {{weight}} {{unit}} per horn',
                    plates: perSide === '' ? '0' : perSide,
                    weight: formatPlateWeight(result.load.perSideWeight),
                    unit: unitLabel,
                  })
                : t('plates.perSideSummary', {
                    defaultValue: '{{plates}} · {{weight}} {{unit}} per side',
                    plates: perSide === '' ? '0' : perSide,
                    weight: formatPlateWeight(result.load.perSideWeight),
                    unit: unitLabel,
                  })}
            </Text>
          )}
        </View>
      )}

      {shownKey != null && inventory.bars.length + plateMachines.length > 1 && (
        <View
          accessibilityRole="radiogroup"
          className="flex-row flex-wrap gap-2"
        >
          {inventory.bars.map((option) => {
            const selected = `bar:${option.id}` === shownKey;
            return (
              <Pressable
                key={option.id}
                onPress={() => setChosenKey(`bar:${option.id}`)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                className={`h-9 justify-center rounded-full px-3 active:opacity-70 ${selected ? 'bg-accent-primary' : 'bg-control'}`}
              >
                <Text
                  className={`text-[14px] font-bold ${selected ? 'text-white' : 'text-text-primary'}`}
                >
                  {`${barLabel(t, option)} ${formatPlateWeight(option.weight)} ${unitLabel}`}
                </Text>
              </Pressable>
            );
          })}
          {plateMachines.map((option) => {
            const selected = `machine:${option.id}` === shownKey;
            return (
              <Pressable
                key={option.id}
                onPress={() => setChosenKey(`machine:${option.id}`)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                className={`h-9 justify-center rounded-full px-3 active:opacity-70 ${selected ? 'bg-accent-primary' : 'bg-control'}`}
              >
                <Text
                  className={`text-[14px] font-bold ${selected ? 'text-white' : 'text-text-primary'}`}
                >
                  {gymMachineTitle(option)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {canRemember && (
        <View className="flex-row items-center justify-between">
          <Text className="text-[15px] text-text-primary">{rememberLabel}</Text>
          <Switch
            accessibilityLabel={rememberLabel}
            value={remembered}
            disabled={saveLink.isPending}
            onValueChange={setRemembered}
          />
        </View>
      )}

      {result?.status === 'exact' && result.load && machine && (
        <Text className="text-[13px] text-text-secondary">
          {t('plates.machineBreakdown', {
            count: result.loadingPoints,
            defaultValue:
              '{{base}} {{unit}} starting weight + {{plates}} {{unit}} of plates over {{count}} horns.',
            defaultValue_one:
              '{{base}} {{unit}} starting weight + {{plates}} {{unit}} of plates on {{count}} horn.',
            defaultValue_other:
              '{{base}} {{unit}} starting weight + {{plates}} {{unit}} of plates over {{count}} horns.',
            base: formatPlateWeight(
              machineBaseWeightIn(machine.base_weight_kg, unit)
            ),
            plates: formatPlateWeight(
              result.load.perSideWeight * result.loadingPoints
            ),
            unit: unitLabel,
          })}
        </Text>
      )}

      {result?.status === 'exact' && result.load && bar && (
        <Text className="text-[13px] text-text-secondary">
          {`${t('plates.sheetBreakdown', {
            defaultValue:
              '{{bar}} {{unit}} bar + {{plates}} {{unit}} of plates.',
            bar: formatPlateWeight(bar.weight),
            plates: formatPlateWeight(result.load.perSideWeight * 2),
            unit: unitLabel,
          })}${
            result.collarsWeight > 0
              ? ` ${t('plates.collarsWeight', {
                  defaultValue: 'collars {{weight}} {{unit}}',
                  weight: formatPlateWeight(result.collarsWeight),
                  unit: unitLabel,
                })}.`
              : ''
          } ${t('plates.barsHint', {
            defaultValue: 'Bars come from your equipment list.',
          })}`}
        </Text>
      )}

      {result?.status === 'exact' && (lighter != null || heavier != null) && (
        <View className="gap-1.5">
          <Text className={eyebrow}>
            {t('plates.nearbyWeights', {
              defaultValue: 'Nearby weights you can load',
            })}
          </Text>
          <View className="flex-row gap-2.5">
            {lighter != null && (
              <NearbyButton
                label={`${formatPlateWeight(lighter)} ${targetUnitLabel}`}
                direction="lighter"
                accessibilityLabel={t('plates.lighterWeight', {
                  defaultValue: 'Lighter: {{weight}} {{unit}}',
                  weight: formatPlateWeight(lighter),
                  unit: targetUnitLabel,
                })}
                onPress={() => setAdjustedWeight(lighter)}
              />
            )}
            {heavier != null && (
              <NearbyButton
                label={`${formatPlateWeight(heavier)} ${targetUnitLabel}`}
                direction="heavier"
                accessibilityLabel={t('plates.heavierWeight', {
                  defaultValue: 'Heavier: {{weight}} {{unit}}',
                  weight: formatPlateWeight(heavier),
                  unit: targetUnitLabel,
                })}
                onPress={() => setAdjustedWeight(heavier)}
              />
            )}
          </View>
        </View>
      )}

      {result?.status === 'inexact' && (
        <View className="gap-1.5 rounded-3xl bg-surface p-4">
          <Text className={eyebrow}>
            {t('plates.cantBeMade', {
              defaultValue: "When the weight can't be made",
            })}
          </Text>
          <Text className="text-[15px] text-text-primary">
            {result.below
              ? `${t('plates.nearestBelow', {
                  defaultValue: 'Nearest below: {{weight}} {{unit}}',
                  weight: formatPlateWeight(result.below.totalWeight),
                  unit: unitLabel,
                })} · ${t('plates.shortBy', {
                  defaultValue: '{{diff}} {{unit}} short of the target',
                  diff: formatPlateWeight(result.shortBy ?? 0),
                  unit: unitLabel,
                })}`
              : machine
                ? t('plates.nothingBelowMachine', {
                    defaultValue:
                      "The target is lighter than the machine's starting weight.",
                  })
                : t('plates.nothingBelow', {
                    defaultValue:
                      'The target is lighter than the empty bar, collars included.',
                  })}
          </Text>
          <Text className="text-[15px] text-text-primary">
            {result.above
              ? `${t('plates.nearestAbove', {
                  defaultValue: 'Nearest above: {{weight}} {{unit}}',
                  weight: formatPlateWeight(result.above.totalWeight),
                  unit: unitLabel,
                })} · ${t('plates.overBy', {
                  defaultValue: '{{diff}} {{unit}} over the target',
                  diff: formatPlateWeight(result.overBy ?? 0),
                  unit: unitLabel,
                })}`
              : t('plates.nothingAbove', {
                  defaultValue:
                    'The target is heavier than your plates can load.',
                })}
          </Text>
        </View>
      )}

      {result?.status === 'too_large' && (
        <Text className="text-[15px] text-text-danger-subtle">
          {t('plates.tooLarge', {
            defaultValue:
              'This inventory is too large to search. Remove some plates or pairs.',
          })}
        </Text>
      )}

      <Pressable
        onPress={handleManage}
        accessibilityRole="link"
        className="self-start py-1 active:opacity-70"
      >
        <Text className="text-[16px] font-bold text-accent-primary">
          {t('plates.editInventory', {
            defaultValue: 'Edit plate inventory',
          })}
        </Text>
      </Pressable>
    </FocusPage>
  );
}

function StepButton({
  label,
  icon,
  disabled,
  onPress,
}: {
  label: string;
  icon: 'add' | 'remove';
  disabled: boolean;
  onPress: () => void;
}) {
  const textPrimary = String(useCSSVariable('--color-text-primary'));
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      className={`h-11 w-11 items-center justify-center rounded-full bg-control active:opacity-70 ${disabled ? 'opacity-40' : ''}`}
    >
      <Icon name={icon} size={22} color={textPrimary} />
    </Pressable>
  );
}

/** A loadable weight with a chevron saying which way it moves from the target. */
function NearbyButton({
  label,
  direction,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  direction: 'lighter' | 'heavier';
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const textPrimary = String(useCSSVariable('--color-text-primary'));
  const icon = (
    <Icon
      name={direction === 'lighter' ? 'chevron-back' : 'chevron-forward'}
      size={16}
      color={textPrimary}
      weight="bold"
    />
  );
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      className="h-11 flex-1 flex-row items-center justify-center gap-1.5 rounded-2xl bg-control active:opacity-70"
    >
      {direction === 'lighter' && icon}
      <Text className="text-[17px] font-bold text-text-primary">{label}</Text>
      {direction === 'heavier' && icon}
    </Pressable>
  );
}
