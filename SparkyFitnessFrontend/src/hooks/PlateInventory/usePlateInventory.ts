import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import {
  CANONICAL_EQUIPMENT,
  resolveBarEquipment,
  resolveCanonicalOrCustomEquipment,
  withBarEquipmentSuggestions,
  withBarKindForNewBarTags,
  withMachineForNewMachineTags,
  type GymMachineResponse,
  type SavePlateInventoryBody,
} from '@workspace/shared';
import {
  deletePlateInventory,
  fetchPlateInventory,
  savePlateInventory,
} from '@/api/PlateInventory/plateInventoryService';
import { plateInventoryKeys } from '@/api/keys/plateInventory';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { toast } from '@/hooks/use-toast';
import { useExerciseInvalidation } from '@/hooks/useInvalidateKeys';
import { useGymMachines } from '@/hooks/GymMachines/useGymMachines';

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
 * exercise names in its equipment. Undefined until loaded.
 */
export const usePlateMachines = (): readonly GymMachineResponse[] | undefined =>
  useGymMachines().data;

/**
 * What an exercise form's equipment field needs to offer the person's named
 * bars and plate-loaded machines: the suggestions (bars, then machines, then
 * the built-in list), the resolver that stores a typed name in its own
 * spelling, and `withBarKind`, which adds the built-in tag for what was
 * picked (Barbell or E-Z curl bar for a bar, machine for a machine), so
 * exercise alternatives still classify the exercise.
 */
export const useBarEquipmentTags = () => {
  const { data: inventory } = usePlateInventory();
  const machines = usePlateMachines();
  const bars = inventory?.bars;
  return useMemo(() => {
    const loaded = (machines ?? []).filter((machine) => machine.plate_loaded);
    const named = [...(bars ?? []), ...loaded];
    return {
      suggestions: withBarEquipmentSuggestions(CANONICAL_EQUIPMENT, named),
      resolveValue: (input: string) =>
        resolveBarEquipment(input, named, resolveCanonicalOrCustomEquipment),
      withBarKind: (previous: readonly string[], next: readonly string[]) =>
        withMachineForNewMachineTags(
          previous,
          withBarKindForNewBarTags(previous, next, bars),
          loaded
        ),
    };
  }, [bars, machines]);
};

/**
 * Reads the inventory once, for code that runs outside render (the workout
 * player's load pass). Null while acting on someone's behalf, when nothing is
 * saved, or when the read fails, so callers fall back to the standard set.
 */
export const useLoadPlateInventory = () => {
  const queryClient = useQueryClient();
  const { isActingOnBehalf } = useActiveUser();
  return useCallback(async () => {
    if (isActingOnBehalf) return null;
    try {
      const response = await queryClient.ensureQueryData({
        queryKey: plateInventoryKeys.all,
        queryFn: fetchPlateInventory,
      });
      return response.inventory;
    } catch {
      return null;
    }
  }, [queryClient, isActingOnBehalf]);
};

export const useSavePlateInventoryMutation = () => {
  const queryClient = useQueryClient();
  const invalidateExercises = useExerciseInvalidation();
  return useMutation({
    mutationFn: (data: SavePlateInventoryBody) => savePlateInventory(data),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: plateInventoryKeys.all });
      // A renamed bar was renamed in the person's exercise equipment too.
      const renamed = saved.exercises_renamed ?? 0;
      if (renamed > 0) {
        invalidateExercises();
        toast({
          description: i18n.t('plates.exercisesRenamed', {
            count: renamed,
            defaultValue: 'Updated the bar name in {{count}} exercises.',
            defaultValue_one: 'Updated the bar name in {{count}} exercise.',
            defaultValue_other: 'Updated the bar name in {{count}} exercises.',
          }),
        });
      }
    },
    meta: {
      successMessage: i18n.t('plates.saved', 'Plates and bars saved.'),
      errorMessage: i18n.t(
        'plates.failedToSave',
        'Failed to save plates and bars.'
      ),
    },
  });
};

export const useResetPlateInventoryMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deletePlateInventory,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: plateInventoryKeys.all });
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
