import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import {
  CANONICAL_EQUIPMENT,
  inventoryConfigFrom,
  plateMachineFor,
  resolveBarEquipment,
  resolveCanonicalOrCustomEquipment,
  usesPlates,
  withBarEquipmentSuggestions,
  type PlateBar,
  type PlateLoadedMachineFields,
  type PlateInventoryConfig,
  type PlateUnit,
  type SavePlateInventoryBody,
} from '@workspace/shared';
import i18n from '../localization/i18n';
import {
  deletePlateInventory,
  fetchPlateInventory,
  savePlateInventory,
} from '../services/api/plateInventoryApi';
import { plateInventoryQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { invalidateEquipmentNameCaches } from './useExerciseMutations';
import { useGymMachines } from './useGymMachines';

/**
 * The person's plates and bars. Until something is saved this is the standard
 * set for `fallbackUnit`, so the calculator works with nothing set up.
 */
export function usePlateInventory(fallbackUnit: PlateUnit) {
  const query = useQuery({
    queryKey: plateInventoryQueryKey,
    queryFn: fetchPlateInventory,
  });

  useRefetchOnFocus(query.refetch);

  const stored = query.data?.inventory ?? null;
  // Stable between renders so the calculator memos that depend on it hold.
  const inventory = useMemo<PlateInventoryConfig>(
    () => inventoryConfigFrom(stored, fallbackUnit),
    [stored, fallbackUnit]
  );

  return {
    inventory,
    hasSaved: stored != null,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

export function usePlateInventoryMutations() {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({
      queryKey: [...plateInventoryQueryKey],
    });
  };

  const saveMutation = useMutation({
    mutationFn: (data: SavePlateInventoryBody) => savePlateInventory(data),
    onSuccess: (saved) => {
      refresh();
      // Bar names count as equipment for exercises, and a renamed bar was
      // renamed in the person's exercise equipment too.
      invalidateEquipmentNameCaches(queryClient);
      const renamed = saved.exercises_renamed ?? 0;
      if (renamed > 0) {
        Toast.show({
          type: 'success',
          text1: i18n.t('plates.exercisesRenamed', {
            count: renamed,
            defaultValue: 'Updated the bar name in {{count}} exercises.',
            defaultValue_one: 'Updated the bar name in {{count}} exercise.',
            defaultValue_other: 'Updated the bar name in {{count}} exercises.',
          }),
        });
      }
    },
  });
  const resetMutation = useMutation({
    mutationFn: deletePlateInventory,
    onSuccess: () => {
      refresh();
      // The named bars are gone, so their names no longer count as equipment.
      invalidateEquipmentNameCaches(queryClient);
    },
  });

  return { saveMutation, resetMutation };
}

/**
 * The person's saved bars (none until an inventory is saved; the standard set
 * has no typed names), for matching equipment tags to bars.
 */
export function useSavedBars(): readonly PlateBar[] | undefined {
  const query = useQuery({
    queryKey: plateInventoryQueryKey,
    queryFn: fetchPlateInventory,
  });
  // Bars edited on another device reach the cache when a screen regains focus.
  useRefetchOnFocus(query.refetch);
  return query.data?.inventory?.bars;
}

/**
 * What an exercise form's equipment field needs to offer the person's named
 * bars and plate-loaded machines: the suggestions (bars, then machines, then
 * the built-in list), the resolver that stores a typed name in its own
 * spelling. No extra tag is added: the server counts these names as their
 * equipment (barbell, E-Z curl bar or machine) when it compares exercises.
 */
export function useBarEquipmentTags() {
  const bars = useSavedBars();
  const { machines } = useGymMachines();
  return useMemo(() => {
    const loaded = machines.filter((machine) => machine.plate_loaded);
    const named = [...(bars ?? []), ...loaded];
    return {
      suggestions: withBarEquipmentSuggestions(CANONICAL_EQUIPMENT, named),
      resolveValue: (input: string) =>
        resolveBarEquipment(input, named, resolveCanonicalOrCustomEquipment),
    };
  }, [bars, machines]);
}

/**
 * Whether an exercise gets the plate calculator: a plate-loaded machine
 * (linked through its workout preset, or named in its equipment) or a bar.
 */
export function useUsesPlates(
  equipment: readonly string[] | null | undefined,
  linkedMachine: PlateLoadedMachineFields | null | undefined
): boolean {
  const bars = useSavedBars();
  const { machines } = useGymMachines();
  return usesPlates(equipment, linkedMachine, machines, bars);
}

/**
 * The plate inventory plus the plate-loaded machine an exercise uses, if
 * any; with no machine the calculator loads a bar.
 */
export function usePlateSetup(
  weightUnit: PlateUnit,
  equipment: readonly string[] | null | undefined,
  linkedMachine: PlateLoadedMachineFields | null | undefined
) {
  const plateInventory = usePlateInventory(weightUnit);
  const { machines } = useGymMachines();
  const machine = plateMachineFor(equipment, linkedMachine, machines);
  return { ...plateInventory, machine };
}
