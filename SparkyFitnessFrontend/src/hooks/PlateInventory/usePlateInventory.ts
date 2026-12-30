import { useCallback } from 'react';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import i18n from 'i18next';
import {
  PLATE_INVENTORY_CHANGED,
  type GetPlateInventoryResponse,
  type GymMachineResponse,
  type SavePlateInventoryBody,
} from '@workspace/shared';
import { HttpApiError } from '@/api/api';
import {
  deletePlateInventory,
  fetchPlateInventory,
  savePlateInventory,
} from '@/api/PlateInventory/plateInventoryService';
import { plateInventoryKeys } from '@/api/keys/plateInventory';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useInvalidateExerciseEquipmentLinks } from '@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks';
import { useGymMachines } from '@/hooks/GymMachines/useGymMachines';
import { startedOn } from '@/utils/queryOwner';
import { OPTIONAL_READ_WAIT_MS, withDeadline } from '@/utils/withDeadline';

// The inventory is the signed-in person's own; the server refuses anyone acting
// on their behalf, so skip the request (and its error toast) and let callers
// fall back to the standard set.
export const usePlateInventory = () => {
  const { isActingOnBehalf } = useActiveUser();
  return useQuery({
    queryKey: plateInventoryKeys.all,
    queryFn: fetchPlateInventory,
    enabled: !isActingOnBehalf,
    select: (data) => data.inventory,
    meta: {
      errorMessage: i18n.t(
        'plates.failedToLoad',
        'Failed to load your plates and bars.'
      ),
    },
  });
};

/**
 * The person's gym machines, for finding the plate-loaded machine an
 * exercise is linked to. Undefined until loaded.
 */
export const usePlateMachines = (): readonly GymMachineResponse[] | undefined =>
  useGymMachines().data;

/**
 * Reads the inventory once, for code that runs outside render (the workout
 * player's load pass), fresh when it was marked stale, like the exercise
 * links it is used with, so a bar saved and remembered since the last read is
 * there. Null while acting on someone's behalf, when nothing is saved, or
 * when the read fails or takes longer than `OPTIONAL_READ_WAIT_MS`, so
 * callers fall back to the standard set.
 */
export const useLoadPlateInventory = () => {
  const queryClient = useQueryClient();
  const { isActingOnBehalf } = useActiveUser();
  return useCallback(async () => {
    if (isActingOnBehalf) return null;
    try {
      const response = await withDeadline(
        queryClient.fetchQuery({
          queryKey: plateInventoryKeys.all,
          queryFn: fetchPlateInventory,
        }),
        OPTIONAL_READ_WAIT_MS
      );
      return response.inventory;
    } catch {
      return null;
    }
  }, [queryClient, isActingOnBehalf]);
};

/** Whether a save was refused because the inventory changed after the form opened. */
export const isPlateInventoryChanged = (error: unknown): boolean =>
  error instanceof HttpApiError &&
  error.status === 409 &&
  error.code === PLATE_INVENTORY_CHANGED;

// Cache what a save or reset left, before the refresh, so a form reopened while
// it is on its way starts from the new updated_at, not a stale one that the
// next save would be refused for. A read that started before the write is
// cancelled first, so its older answer cannot land on top.
const showStoredInventory = async (
  queryClient: QueryClient,
  inventory: GetPlateInventoryResponse['inventory']
) => {
  await queryClient.cancelQueries({ queryKey: plateInventoryKeys.all });
  queryClient.setQueryData<GetPlateInventoryResponse>(plateInventoryKeys.all, {
    inventory,
  });
  void queryClient.invalidateQueries({ queryKey: plateInventoryKeys.all });
};

// useAuth clears the whole cache when another account or profile takes over, so
// a save or reset notes the cached inventory it started on and an answer that
// arrives after a clear is not shown. The entry is made first when nothing has
// read the inventory yet, so a clear in between is seen then too.
const startedOnInventory = (queryClient: QueryClient) => {
  queryClient
    .getQueryCache()
    .build(queryClient, { queryKey: plateInventoryKeys.all });
  return startedOn(queryClient, plateInventoryKeys.all);
};

export const useSavePlateInventoryMutation = () => {
  const queryClient = useQueryClient();
  const invalidateLinks = useInvalidateExerciseEquipmentLinks();
  return useMutation({
    mutationFn: (data: SavePlateInventoryBody) => savePlateInventory(data),
    onMutate: () => startedOnInventory(queryClient),
    onSuccess: async (saved, _data, started) => {
      if (!started?.isCurrent()) return;
      await showStoredInventory(queryClient, saved);
      // A removed bar loses its exercise links, and a bar's kind decides the
      // equipment its linked exercises count as.
      invalidateLinks();
    },
    onError: async (error) => {
      // Read the latest before the save settles, so reopening the form after
      // the message starts from it.
      if (isPlateInventoryChanged(error)) {
        await queryClient.invalidateQueries({
          queryKey: plateInventoryKeys.all,
        });
      }
    },
    meta: {
      successMessage: i18n.t('plates.saved', 'Plates and bars saved.'),
      // The dialog shows why a save failed, next to the form.
      silentError: true,
    },
  });
};

export const useResetPlateInventoryMutation = () => {
  const queryClient = useQueryClient();
  const invalidateLinks = useInvalidateExerciseEquipmentLinks();
  return useMutation({
    mutationFn: deletePlateInventory,
    onMutate: () => startedOnInventory(queryClient),
    onSuccess: async (_result, _data, started) => {
      if (!started?.isCurrent()) return;
      // Nothing is saved now, so no updated_at is sent next time.
      await showStoredInventory(queryClient, null);
      // The bars are gone, and so are the exercise links to them.
      invalidateLinks();
    },
    meta: {
      successMessage: i18n.t('plates.reset', 'Plates and bars reset.'),
      errorMessage: i18n.t(
        'plates.failedToReset',
        'Failed to reset plates and bars.'
      ),
    },
  });
};
