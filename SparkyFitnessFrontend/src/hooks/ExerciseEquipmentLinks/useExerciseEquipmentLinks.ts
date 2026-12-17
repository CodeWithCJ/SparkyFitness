import { useCallback, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import i18n from 'i18next';
import type {
  ExerciseEquipmentLink,
  SetExerciseEquipmentLinkBody,
} from '@workspace/shared';
import {
  clearExerciseEquipmentLink,
  fetchExerciseEquipmentLinks,
  setExerciseEquipmentLink,
} from '@/api/ExerciseEquipmentLinks/exerciseEquipmentLinkService';
import { exerciseEquipmentLinkKeys } from '@/api/keys/exerciseEquipmentLinks';
import { exerciseSearchKeys } from '@/api/keys/exercises';
import { useActiveUser } from '@/contexts/ActiveUserContext';

/**
 * The bar or plate-loaded machine the person chose for each exercise, by
 * exercise id. The links are the signed-in person's own, like their plates
 * and bars, so nothing is read while acting on someone's behalf.
 */
export const useExerciseEquipmentLinks = () => {
  const { isActingOnBehalf } = useActiveUser();
  return useQuery({
    queryKey: exerciseEquipmentLinkKeys.all,
    queryFn: fetchExerciseEquipmentLinks,
    enabled: !isActingOnBehalf,
    select: (data) =>
      new Map<string, ExerciseEquipmentLink>(
        data.links.map((link) => [link.exercise_id, link])
      ),
    meta: {
      errorMessage: i18n.t(
        'plates.failedToLoadLinks',
        'Failed to load the bars and machines your exercises use.'
      ),
    },
  });
};

/** Refreshes the links and what depends on them (the library filters). */
export const useInvalidateExerciseEquipmentLinks = () => {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: exerciseEquipmentLinkKeys.all });
    // A linked bar or machine counts as its equipment in library filters.
    queryClient.invalidateQueries({ queryKey: exerciseSearchKeys.all });
  };
};

/**
 * Links an exercise to a bar or plate-loaded machine, or clears its link
 * (`link: null`), so the plate calculator uses it next time.
 */
export const useSetExerciseEquipmentLinkMutation = () => {
  const invalidate = useInvalidateExerciseEquipmentLinks();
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
    onSuccess: invalidate,
    meta: {
      errorMessage: i18n.t(
        'plates.failedToSaveLink',
        'Failed to save the bar or machine for this exercise.'
      ),
    },
  });
};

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
 * The "Bar or machine" choice of an exercise form. It follows the saved link
 * of the exercise being edited (`edit(id)`, or `edit(null)` for a new one)
 * until the person picks something, and `save(id)` writes a changed choice
 * after the exercise itself is saved; `copyTo` saves it for a copy. A failed
 * link save is reported by the mutation and never undoes the exercise save.
 */
export const useExerciseEquipmentLinkChoice = () => {
  const queryClient = useQueryClient();
  const { isActingOnBehalf } = useActiveUser();
  const { data: links } = useExerciseEquipmentLinks();
  const { mutateAsync } = useSetExerciseEquipmentLinkMutation();
  const [editing, setEditing] = useState<string | null>(null);
  const [picked, setPicked] = useState<EquipmentLinkChoice | null>(null);
  const saved = choiceFromLink(editing ? links?.get(editing) : null);
  const choice = picked ?? saved;

  const edit = useCallback((exerciseId: string | null) => {
    setEditing(exerciseId);
    setPicked(null);
  }, []);

  const write = useCallback(
    async (exerciseId: string, next: EquipmentLinkChoice) => {
      try {
        await mutateAsync({ exerciseId, link: linkFromChoice(next) });
      } catch {
        // The mutation's error toast says so; the exercise is saved.
      }
    },
    [mutateAsync]
  );

  const save = useCallback(
    async (exerciseId: string) => {
      if (picked == null || picked === saved) return;
      await write(exerciseId, picked);
    },
    [picked, saved, write]
  );

  const copyTo = useCallback(
    async (exerciseId: string) => {
      let next = picked;
      if (next == null) {
        // Nothing picked: the copy keeps the original's link, which may not
        // have loaded yet when the copy is saved, so read it first.
        if (!editing || isActingOnBehalf) return;
        try {
          const data = await queryClient.ensureQueryData({
            queryKey: exerciseEquipmentLinkKeys.all,
            queryFn: fetchExerciseEquipmentLinks,
          });
          next = choiceFromLink(
            data.links.find((link) => link.exercise_id === editing)
          );
        } catch {
          return;
        }
      }
      if (next === 'automatic') return;
      await write(exerciseId, next);
    },
    [picked, editing, isActingOnBehalf, queryClient, write]
  );

  return { choice, setChoice: setPicked, edit, save, copyTo };
};
