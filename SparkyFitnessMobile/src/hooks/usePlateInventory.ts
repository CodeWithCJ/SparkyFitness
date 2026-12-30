import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  inventoryConfigFrom,
  PLATE_INVENTORY_CHANGED,
  plateMachineFor,
  usesPlates,
  type PlateLoadedMachineFields,
  type PlateInventoryConfig,
  type GetPlateInventoryResponse,
  type PlateUnit,
  type SavePlateInventoryBody,
} from '@workspace/shared';
import {
  deletePlateInventory,
  fetchPlateInventory,
  savePlateInventory,
} from '../services/api/plateInventoryApi';
import { ApiError } from '../services/api/errors';
import { accountGeneration } from '../offline/accountGeneration';
import { plateInventoryQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { invalidateEquipmentLinkCaches } from './useExerciseMutations';
import { useGymMachines } from './useGymMachines';
import { useExerciseEquipmentLinks } from './useExerciseEquipmentLinks';

/**
 * The person's plates and bars. Until something is saved this is the standard
 * set for `fallbackUnit`, so the calculator works with nothing set up.
 */
export function usePlateInventory(fallbackUnit: PlateUnit) {
  const query = useQuery({
    queryKey: plateInventoryQueryKey,
    queryFn: fetchPlateInventory,
  });

  // Every card on a workout screen calls this hook, so a focus refresh must
  // join a read already on its way instead of cancelling and restarting it,
  // or each card sends its own request.
  const { refetch } = query;
  const refetchShared = useCallback(
    () => void refetch({ cancelRefetch: false }),
    [refetch]
  );
  useRefetchOnFocus(refetchShared);

  const stored = query.data?.inventory ?? null;
  // Stable between renders so the calculator memos that depend on it hold.
  const inventory = useMemo<PlateInventoryConfig>(
    () => inventoryConfigFrom(stored, fallbackUnit),
    [stored, fallbackUnit]
  );

  return {
    inventory,
    hasSaved: stored != null,
    /** `updated_at` of the saved inventory, null when none is saved. */
    updatedAt: stored?.updated_at ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

/** Whether a save was refused because the inventory changed after the form opened. */
export function isPlateInventoryChanged(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.statusCode !== 409) return false;
  try {
    const body: unknown = JSON.parse(error.body ?? '');
    return (
      typeof body === 'object' &&
      body !== null &&
      (body as { code?: unknown }).code === PLATE_INVENTORY_CHANGED
    );
  } catch {
    return false;
  }
}

export function usePlateInventoryMutations() {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: [...plateInventoryQueryKey],
    });
  // Cache what a save or reset left, before the refresh, so the screen opened
  // again while it is on its way starts from the new updated_at, not a stale
  // one that the next save would be refused for. A read that started before
  // the write (a focus refresh joins one) is cancelled first, so its older
  // answer cannot land on top.
  const showStored = async (
    inventory: GetPlateInventoryResponse['inventory']
  ) => {
    await queryClient.cancelQueries({ queryKey: plateInventoryQueryKey });
    queryClient.setQueryData<GetPlateInventoryResponse>(
      plateInventoryQueryKey,
      { inventory }
    );
    void refresh();
  };

  const saveMutation = useMutation({
    mutationFn: (data: SavePlateInventoryBody) => savePlateInventory(data),
    // A write that answers after an account change was made for the previous
    // account, whose inventory must not be shown. The account generation
    // tells, whether or not the inventory had been read when the save began.
    onMutate: () => accountGeneration(),
    onSuccess: async (saved, _data, startedUnder) => {
      if (startedUnder !== accountGeneration()) return;
      await showStored(saved);
      // A removed bar loses its exercise links, and a bar's kind decides the
      // equipment its linked exercises count as.
      invalidateEquipmentLinkCaches(queryClient);
    },
    onError: async (error) => {
      // Read the latest before the save settles, so the screen opened again
      // after the message starts from it.
      if (isPlateInventoryChanged(error)) await refresh();
    },
  });
  const resetMutation = useMutation({
    mutationFn: deletePlateInventory,
    onMutate: () => accountGeneration(),
    onSuccess: async (_result, _data, startedUnder) => {
      if (startedUnder !== accountGeneration()) return;
      // Nothing is saved now, so no updated_at is sent next time.
      await showStored(null);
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
  const { links } = useExerciseEquipmentLinks();
  const link = exerciseId ? (links.get(exerciseId) ?? null) : null;
  const { machines } = useGymMachines();
  return usesPlates(equipment, presetMachine, link, machines);
}

/**
 * The plate inventory plus what the calculator loads for an exercise: the
 * plate-loaded machine (its preset's, or the one linked to it), else a bar,
 * for which `link` names the bar the person chose (`barForExercise`).
 * `equipmentLoading` is true while the exercise's link, or the machine it
 * names, is still being read for the first time, and `equipmentFailed` when
 * that first read failed, so what to load is unknown until a read succeeds.
 * Neither is set when the preset's plate-loaded machine decides, since the
 * link and the machine list do not change what is loaded then.
 */
export function usePlateSetup(
  weightUnit: PlateUnit,
  presetMachine: PlateLoadedMachineFields | null | undefined,
  exerciseId: string | null | undefined
) {
  const plateInventory = usePlateInventory(weightUnit);
  const {
    machines,
    isLoading: machinesLoading,
    isLoadingError: machinesFailed,
  } = useGymMachines();
  const {
    links,
    isLoading: linksLoading,
    isLoadingError: linksFailed,
  } = useExerciseEquipmentLinks();
  const link = exerciseId ? (links.get(exerciseId) ?? null) : null;
  const machine = plateMachineFor(presetMachine, link, machines);
  const needsLookup = exerciseId != null && !presetMachine?.plate_loaded;
  const equipmentLoading =
    needsLookup &&
    (linksLoading || (link?.gym_machine_id != null && machinesLoading));
  const equipmentFailed =
    needsLookup &&
    (linksFailed || (link?.gym_machine_id != null && machinesFailed));
  return {
    ...plateInventory,
    machine,
    link,
    equipmentLoading,
    equipmentFailed,
  };
}
