import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import {
  CANONICAL_EQUIPMENT,
  inventoryConfigFrom,
  resolveBarEquipment,
  resolveCanonicalOrCustomEquipment,
  withBarEquipmentSuggestions,
  withBarKindForNewBarTags,
  type PlateBar,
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
import { invalidateExerciseLibraryCaches } from './useExerciseMutations';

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
      // A renamed bar was renamed in the person's exercise equipment too.
      const renamed = saved.exercises_renamed ?? 0;
      if (renamed > 0) {
        invalidateExerciseLibraryCaches(queryClient);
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
    onSuccess: refresh,
  });

  return { saveMutation, resetMutation };
}

/**
 * The person's saved bars (none until an inventory is saved; the standard set
 * has no typed names), for matching equipment tags to bars.
 */
export function useSavedBars(): readonly PlateBar[] | undefined {
  const { data } = useQuery({
    queryKey: plateInventoryQueryKey,
    queryFn: fetchPlateInventory,
  });
  return data?.inventory?.bars;
}

/**
 * What an exercise form's equipment field needs to offer the person's named
 * bars: the suggestions (bars first), the resolver that stores a typed bar
 * name in the bar's spelling, and `withBarKind`, which adds the built-in tag
 * for a bar (Barbell, or E-Z curl bar for an EZ bar) when a bar is picked, so
 * exercise alternatives still treat the exercise as a bar lift.
 */
export function useBarEquipmentTags() {
  const bars = useSavedBars();
  return useMemo(
    () => ({
      suggestions: withBarEquipmentSuggestions(CANONICAL_EQUIPMENT, bars),
      resolveValue: (input: string) =>
        resolveBarEquipment(input, bars, resolveCanonicalOrCustomEquipment),
      withBarKind: (previous: readonly string[], next: readonly string[]) =>
        withBarKindForNewBarTags(previous, next, bars),
    }),
    [bars]
  );
}
