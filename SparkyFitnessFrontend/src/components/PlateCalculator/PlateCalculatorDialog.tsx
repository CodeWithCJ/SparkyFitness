import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  barForExercise,
  calculatePlateLoad,
  convertPlateWeight,
  getPrecision,
  gymMachineTitle,
  inventoryConfigFrom,
  machineBaseWeightIn,
  plateCalcInputFor,
  plateCalcInputForMachine,
  suggestBar,
  type PlateBar,
  type PlateLoad,
  type PlateLoadedMachineFields,
  type PlateUnit,
} from '@workspace/shared';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  usePlateInventory,
  usePlateMachines,
} from '@/hooks/PlateInventory/usePlateInventory';
import {
  useExerciseEquipmentLinks,
  useSetExerciseEquipmentLinkMutation,
} from '@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import type { WeightUnit } from '@/contexts/PreferencesContext';
import { kgToLbs } from '@/utils/unitConversions';
import { barLabel, formatPlateWeight } from './plateFormat';

interface PlateCalculatorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The set's weight in kilograms, as stored; null when none is typed. */
  weightKg: number | null | undefined;
  weightUnit: WeightUnit;
  equipment?: string[] | null;
  /**
   * The machine the exercise's workout preset links. A plate-loaded one is
   * loaded instead of a bar, and the choice below is not offered.
   */
  machine?: PlateLoadedMachineFields | null;
  /**
   * The exercise, for the bar or plate-loaded machine the person linked to
   * it and for "Remember for this exercise". Without it the choice is for
   * this time only.
   */
  exerciseId?: string | null;
}

/** A choice in the bar or machine picker. */
const barKey = (id: string) => `bar:${id}`;
const machineKey = (id: string) => `machine:${id}`;

/** Plates are measured in kg or lb; stones show as pounds. */
const plateUnitFor = (unit: WeightUnit): PlateUnit =>
  unit === 'kg' ? 'kg' : 'lbs';

const PlateLoadView: React.FC<{
  load: PlateLoad;
  unit: PlateUnit;
  /** Loaded on a machine's horns rather than a bar's two sides. */
  onMachine?: boolean;
}> = ({ load, unit, onMachine = false }) => {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      {load.plates.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {onMachine
            ? t(
                'plates.noPlatesMachine',
                'No plates, the starting weight alone.'
              )
            : t('plates.noPlates', 'No plates, the bar alone.')}
        </p>
      ) : (
        <ul
          className="flex flex-wrap gap-2"
          aria-label={
            onMachine
              ? t('plates.perHorn', 'Plates on each horn')
              : t('plates.perSide', 'Plates on each side')
          }
        >
          {load.plates.map((plate) => (
            <li
              key={plate.weight}
              className="rounded-md border bg-muted px-2 py-1 text-sm font-medium tabular-nums"
            >
              {plate.count} × {formatPlateWeight(plate.weight)} {unit}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground tabular-nums">
        {onMachine
          ? t(
              'plates.loadSummaryMachine',
              '{{perSide}} {{unit}} per horn · {{total}} {{unit}} total',
              {
                perSide: formatPlateWeight(load.perSideWeight),
                total: formatPlateWeight(load.totalWeight),
                unit,
              }
            )
          : t(
              'plates.loadSummary',
              '{{perSide}} {{unit}} per side · {{total}} {{unit}} total',
              {
                perSide: formatPlateWeight(load.perSideWeight),
                total: formatPlateWeight(load.totalWeight),
                unit,
              }
            )}
      </p>
    </div>
  );
};

export const PlateCalculatorDialog: React.FC<PlateCalculatorDialogProps> = ({
  open,
  onOpenChange,
  weightKg,
  weightUnit,
  equipment,
  machine: presetMachine,
  exerciseId,
}) => {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const { data: stored } = usePlateInventory();
  const machines = usePlateMachines();
  const { data: links } = useExerciseEquipmentLinks();
  const saveLink = useSetExerciseEquipmentLinkMutation();
  const link = exerciseId ? (links?.get(exerciseId) ?? null) : null;
  const targetUnit = plateUnitFor(weightUnit);
  const inventory = useMemo(
    () => inventoryConfigFrom(stored, targetUnit),
    [stored, targetUnit]
  );
  const plateMachines = useMemo(
    () => (machines ?? []).filter((m) => m.plate_loaded),
    [machines]
  );
  // The preset's plate-loaded machine decides; otherwise the person picks a
  // bar or plate-loaded machine, starting from the exercise's link.
  const fixedMachine = presetMachine?.plate_loaded ? presetMachine : null;
  const linkedMachine = link?.gym_machine_id
    ? (plateMachines.find((m) => m.id === link.gym_machine_id) ?? null)
    : null;
  const linkedKey = linkedMachine
    ? machineKey(linkedMachine.id)
    : link?.bar_id && inventory.bars.some((b) => b.id === link.bar_id)
      ? barKey(link.bar_id)
      : null;
  const suggested = barForExercise(equipment, link, inventory.bars);
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  const selectedKey =
    chosenKey ?? linkedKey ?? (suggested ? barKey(suggested.id) : null);

  const pickedMachine = fixedMachine
    ? null
    : (plateMachines.find((m) => machineKey(m.id) === selectedKey) ?? null);
  const machine: PlateLoadedMachineFields | null =
    fixedMachine ?? pickedMachine;
  // A plate-loaded machine is loaded on its horns instead of a bar.
  const bar: PlateBar | null = machine
    ? null
    : (inventory.bars.find((b) => barKey(b.id) === selectedKey) ??
      suggestBar(equipment, inventory.bars));
  const shownKey = machine
    ? fixedMachine
      ? null
      : selectedKey
    : bar
      ? barKey(bar.id)
      : null;
  const canRemember =
    exerciseId != null &&
    !fixedMachine &&
    !isActingOnBehalf &&
    shownKey != null;
  const remembered = linkedKey != null && linkedKey === shownKey;
  const setRemembered = (on: boolean) => {
    if (!exerciseId) return;
    if (!on) {
      // Keep this bar or machine on screen; only the next opening changes.
      setChosenKey(shownKey);
      saveLink.mutate({ exerciseId, link: null });
      return;
    }
    if (pickedMachine) {
      saveLink.mutate({
        exerciseId,
        link: { gym_machine_id: pickedMachine.id },
      });
    } else if (bar) {
      saveLink.mutate({ exerciseId, link: { bar_id: bar.id } });
    }
  };

  // The weight as the set row shows it, so the target is what the person
  // sees, not a longer decimal from the stored kilograms.
  const target = useMemo(() => {
    if (weightKg == null || !Number.isFinite(weightKg)) return null;
    const shown = targetUnit === 'kg' ? weightKg : kgToLbs(weightKg);
    return Number(shown.toFixed(getPrecision('weight', targetUnit)));
  }, [weightKg, targetUnit]);

  const result = useMemo(() => {
    if (target == null) return null;
    if (machine) {
      return calculatePlateLoad(
        plateCalcInputForMachine(inventory, machine, target, targetUnit)
      );
    }
    if (!bar) return null;
    return calculatePlateLoad(
      plateCalcInputFor(inventory, bar, target, targetUnit)
    );
  }, [inventory, bar, machine, target, targetUnit]);

  const unit = inventory.unit;
  const inTargetUnit = (value: number) =>
    formatPlateWeight(convertPlateWeight(value, unit, targetUnit));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t('plates.calculatorTitle', 'Plate calculator')}
          </DialogTitle>
          <DialogDescription>
            {target != null
              ? t('plates.target', 'Target {{weight}} {{unit}}', {
                  weight: formatPlateWeight(target),
                  unit: targetUnit,
                })
              : t('plates.enterWeight', 'Enter a weight for the set first.')}
          </DialogDescription>
        </DialogHeader>

        {(bar || machine) && target != null && result && (
          <div className="space-y-4">
            {machine && (
              <p className="text-sm tabular-nums">
                {t(
                  'plates.machineSummary',
                  '{{machine}} · starting weight {{weight}} {{unit}} · {{count}} horns',
                  {
                    machine: machine.name,
                    weight: formatPlateWeight(
                      machineBaseWeightIn(machine.base_weight_kg, unit)
                    ),
                    count: result.loadingPoints,
                    unit,
                  }
                )}
              </p>
            )}
            {!fixedMachine && shownKey != null && (
              <div className="space-y-1">
                <Label htmlFor="plate-calc-bar">
                  {plateMachines.length > 0
                    ? t('plates.barOrMachine', 'Bar or machine')
                    : t('plates.bar', 'Bar')}
                </Label>
                <Select value={shownKey} onValueChange={setChosenKey}>
                  <SelectTrigger id="plate-calc-bar">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {inventory.bars.map((b) => (
                      <SelectItem key={b.id} value={barKey(b.id)}>
                        {barLabel(t, b)} · {formatPlateWeight(b.weight)} {unit}
                      </SelectItem>
                    ))}
                    {plateMachines.map((m) => (
                      <SelectItem key={m.id} value={machineKey(m.id)}>
                        {gymMachineTitle(m)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {canRemember && (
                  <div className="flex items-center gap-2 pt-1">
                    <Checkbox
                      id="plate-calc-remember"
                      checked={remembered}
                      disabled={saveLink.isPending}
                      onCheckedChange={(checked) =>
                        setRemembered(checked === true)
                      }
                    />
                    <Label
                      htmlFor="plate-calc-remember"
                      className="text-sm font-normal"
                    >
                      {t(
                        'plates.rememberForExercise',
                        'Remember for this exercise'
                      )}
                    </Label>
                  </div>
                )}
              </div>
            )}

            {result.status === 'invalid' && (
              <p role="status" className="text-sm text-muted-foreground">
                {t('plates.enterWeight', 'Enter a weight for the set first.')}
              </p>
            )}
            {result.status === 'too_large' && (
              <p role="alert" className="text-sm text-destructive">
                {t(
                  'plates.tooLarge',
                  'This inventory is too large to search. Remove some plates or pairs.'
                )}
              </p>
            )}

            {result.status === 'exact' && result.load && (
              <section className="space-y-2">
                <p className="text-sm tabular-nums">
                  {machine
                    ? t(
                        'plates.baseWeight',
                        'Starting weight {{weight}} {{unit}}',
                        {
                          weight: formatPlateWeight(result.barWeight),
                          unit,
                        }
                      )
                    : t('plates.barWeight', 'Bar {{weight}} {{unit}}', {
                        weight: formatPlateWeight(result.barWeight),
                        unit,
                      })}
                  {result.collarsWeight > 0 &&
                    ` · ${t(
                      'plates.collarsWeight',
                      'collars {{weight}} {{unit}}',
                      {
                        weight: formatPlateWeight(result.collarsWeight),
                        unit,
                      }
                    )}`}
                </p>
                <PlateLoadView
                  load={result.load}
                  unit={unit}
                  onMachine={machine != null}
                />
                {unit !== targetUnit && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {t('plates.convertedTotal', '= {{weight}} {{unit}}', {
                      weight: inTargetUnit(result.load.totalWeight),
                      unit: targetUnit,
                    })}
                  </p>
                )}
              </section>
            )}

            {result.status === 'inexact' && (
              <section className="space-y-3">
                <p role="status" className="text-sm font-medium">
                  {t(
                    'plates.cannotLoad',
                    'Your plates cannot make exactly {{weight}} {{unit}}.',
                    { weight: formatPlateWeight(result.target), unit }
                  )}
                </p>
                {result.below ? (
                  <div className="space-y-1">
                    <h4 className="text-sm font-semibold">
                      {t(
                        'plates.nearestBelow',
                        'Nearest below: {{weight}} {{unit}}',
                        {
                          weight: formatPlateWeight(result.below.totalWeight),
                          unit,
                        }
                      )}
                    </h4>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {t(
                        'plates.shortBy',
                        '{{diff}} {{unit}} short of the target',
                        {
                          diff: formatPlateWeight(result.shortBy ?? 0),
                          unit,
                        }
                      )}
                    </p>
                    <PlateLoadView
                      load={result.below}
                      unit={unit}
                      onMachine={machine != null}
                    />
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {machine
                      ? t(
                          'plates.nothingBelowMachine',
                          "The target is lighter than the machine's starting weight."
                        )
                      : t(
                          'plates.nothingBelow',
                          'The target is lighter than the empty bar, collars included.'
                        )}
                  </p>
                )}
                {result.above ? (
                  <div className="space-y-1">
                    <h4 className="text-sm font-semibold">
                      {t(
                        'plates.nearestAbove',
                        'Nearest above: {{weight}} {{unit}}',
                        {
                          weight: formatPlateWeight(result.above.totalWeight),
                          unit,
                        }
                      )}
                    </h4>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {t('plates.overBy', '{{diff}} {{unit}} over the target', {
                        diff: formatPlateWeight(result.overBy ?? 0),
                        unit,
                      })}
                    </p>
                    <PlateLoadView
                      load={result.above}
                      unit={unit}
                      onMachine={machine != null}
                    />
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t(
                      'plates.nothingAbove',
                      'The target is heavier than your plates can load.'
                    )}
                  </p>
                )}
              </section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
