import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ExerciseEquipmentLink,
  SetExerciseEquipmentLinkBody,
} from '@workspace/shared';
import {
  clearExerciseEquipmentLink,
  fetchExerciseEquipmentLinks,
  setExerciseEquipmentLink,
} from '../services/api/exerciseEquipmentLinkApi';
import { exerciseEquipmentLinksQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { invalidateEquipmentLinkCaches } from './useExerciseMutations';

/** The bar or plate-loaded machine the person chose for each exercise. */
export function useExerciseEquipmentLinks() {
  const query = useQuery({
    queryKey: exerciseEquipmentLinksQueryKey,
    queryFn: fetchExerciseEquipmentLinks,
  });
  // Links set on another device reach the cache when a screen regains focus.
  // Every card on a workout screen calls this hook, so a focus refresh must
  // join a read already on its way instead of cancelling and restarting it,
  // or each card sends its own request.
  const { refetch } = query;
  const refetchShared = useCallback(
    () => void refetch({ cancelRefetch: false }),
    [refetch]
  );
  useRefetchOnFocus(refetchShared);
  const links = useMemo(
    () =>
      new Map<string, ExerciseEquipmentLink>(
        (query.data?.links ?? []).map((link) => [link.exercise_id, link])
      ),
    [query.data]
  );
  return {
    links,
    isLoading: query.isLoading,
    isSuccess: query.isSuccess,
    /** The first read failed, so the links are unknown (not "none"). */
    isLoadingError: query.isLoadingError,
  };
}

/**
 * Links an exercise to a bar or plate-loaded machine, or clears its link
 * (`link: null`), so the plate calculator uses it next time.
 */
export function useSetExerciseEquipmentLinkMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      exerciseId,
      link,
    }: {
      exerciseId: string;
      link: SetExerciseEquipmentLinkBody | null;
    }): Promise<unknown> =>
      link
        ? setExerciseEquipmentLink(exerciseId, link)
        : clearExerciseEquipmentLink(exerciseId),
    onSuccess: () => invalidateEquipmentLinkCaches(queryClient),
  });
}

/** A form's choice: automatic (no link), or a bar or machine by id. */
export type EquipmentLinkChoice =
  'automatic' | `bar:${string}` | `machine:${string}`;

export const choiceFromLink = (
  link: ExerciseEquipmentLink | null | undefined
): EquipmentLinkChoice =>
  link?.bar_id
    ? `bar:${link.bar_id}`
    : link?.gym_machine_id
      ? `machine:${link.gym_machine_id}`
      : 'automatic';

const linkFromChoice = (
  choice: EquipmentLinkChoice
): SetExerciseEquipmentLinkBody | null =>
  choice.startsWith('bar:')
    ? { bar_id: choice.slice('bar:'.length) }
    : choice.startsWith('machine:')
      ? { gym_machine_id: choice.slice('machine:'.length) }
      : null;

/**
 * The "Bar or machine" choice of the exercise form. It follows the saved link
 * of `exerciseId` (null for a new exercise) until the person picks something,
 * and `save(id)` writes a changed choice after the exercise itself is saved;
 * `copyTo(id)` saves the choice for a new exercise or a copy.
 * A failed link save is reported to `onError` and never undoes the exercise.
 */
export function useExerciseEquipmentLinkChoice(
  exerciseId: string | null | undefined,
  onError?: (error: unknown) => void
) {
  const { links, isSuccess: linksLoaded } = useExerciseEquipmentLinks();
  const saved = choiceFromLink(exerciseId ? links.get(exerciseId) : null);
  const queryClient = useQueryClient();
  const { mutateAsync } = useSetExerciseEquipmentLinkMutation();
  const [picked, setPicked] = useState<EquipmentLinkChoice | null>(null);
  const choice = picked ?? saved;

  const save = useCallback(
    async (id: string) => {
      if (picked == null) return;
      // Until the links load, `saved` is only the Automatic default, so an
      // explicit pick is written whatever it is.
      if (linksLoaded && picked === saved) return;
      try {
        await mutateAsync({ exerciseId: id, link: linkFromChoice(picked) });
      } catch (error) {
        onError?.(error);
      }
    },
    [picked, saved, linksLoaded, mutateAsync, onError]
  );

  /** Saves the choice for a copy of the exercise (or a new one). */
  const copyTo = useCallback(
    async (id: string) => {
      try {
        let next = picked;
        if (next == null) {
          // Nothing picked: a copy keeps the original's link, which may not
          // have loaded yet when it is saved, so read it first.
          if (!exerciseId) return;
          const data = await queryClient.ensureQueryData({
            queryKey: exerciseEquipmentLinksQueryKey,
            queryFn: fetchExerciseEquipmentLinks,
          });
          next = choiceFromLink(
            data.links.find((link) => link.exercise_id === exerciseId)
          );
        }
        if (next === 'automatic') return;
        await mutateAsync({ exerciseId: id, link: linkFromChoice(next) });
      } catch (error) {
        onError?.(error);
      }
    },
    [picked, exerciseId, queryClient, mutateAsync, onError]
  );

  return { choice, setChoice: setPicked, save, copyTo };
}
