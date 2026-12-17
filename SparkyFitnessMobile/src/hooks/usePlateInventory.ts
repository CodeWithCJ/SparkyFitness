import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  inventoryConfigFrom,
  plateMachineFor,
  usesPlates,
  type PlateLoadedMachineFields,
  type PlateInventoryConfig,
  type PlateUnit,
  type SavePlateInventoryBody,
} from '@workspace/shared';
import {
  deletePlateInventory,
  fetchPlateInventory,
  savePlateInventory,
} from '../services/api/plateInventoryApi';
import { plateInventoryQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { invalidateEquipmentLinkCaches } from './useExerciseMutations';
import { useGymMachines } from './useGymMachines';
import { useExerciseEquipmentLink } from './useExerciseEquipmentLinks';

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
    onSuccess: () => {
      refresh();
      // A removed bar loses its exercise links, and a bar's kind decides the
      // equipment its linked exercises count as.
      invalidateEquipmentLinkCaches(queryClient);
    },
  });
  const resetMutation = useMutation({
    mutationFn: deletePlateInventory,
    onSuccess: () => {
      refresh();
      // The bars are gone, and so are the exercise links to them.
      invalidateEquipmentLinkCaches(queryClient);
    },
  });

  return { saveMutation, resetMutation };
}

/**
 * Whether an exercise gets the plate calculator: a plate-loaded machine
 * (its workout preset's, or the one linked to the exercise), a linked bar,
 * or equipment loaded on a bar.
 */
export function useUsesPlates(
  equipment: readonly string[] | null | undefined,
  presetMachine: PlateLoadedMachineFields | null | undefined,
  exerciseId: string | null | undefined
): boolean {
  const link = useExerciseEquipmentLink(exerciseId);
  const { machines } = useGymMachines();
  return usesPlates(equipment, presetMachine, link, machines);
}

/**
 * The plate inventory plus what the calculator loads for an exercise: the
 * plate-loaded machine (its preset's, or the one linked to it), else a bar,
 * for which `link` names the bar the person chose (`barForExercise`).
 */
export function usePlateSetup(
  weightUnit: PlateUnit,
  presetMachine: PlateLoadedMachineFields | null | undefined,
  exerciseId: string | null | undefined
) {
  const plateInventory = usePlateInventory(weightUnit);
  const { machines } = useGymMachines();
  const link = useExerciseEquipmentLink(exerciseId);
  const machine = plateMachineFor(presetMachine, link, machines);
  return { ...plateInventory, machine, link };
}
