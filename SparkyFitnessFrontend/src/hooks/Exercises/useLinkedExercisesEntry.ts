import {
  linkedCopies,
  mergeLinkedSessions,
  sessionEntries,
} from '@workspace/shared';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useExerciseEntries } from '@/hooks/Exercises/useExerciseEntries';

/**
 * Where to read a recording's exercises and sets from. A recording linked to a
 * logged workout has none of its own, so they, and the name, come from the copy
 * that supplies them.
 */
export function useLinkedExercisesEntry<T>(entry: T): {
  entry: T | Record<string, unknown>;
  name: string | null;
} {
  const { activeUserId } = useActiveUser();
  const row = entry as
    | { id?: string; entry_date?: string; calorie_link_id?: string | null }
    | null
    | undefined;
  const date = row?.calorie_link_id ? (row.entry_date ?? '') : '';
  const { data } = useExerciseEntries(
    date.slice(0, 10),
    activeUserId ?? undefined
  );
  const linked = mergeLinkedSessions(data ?? []).find((workout) =>
    workout.linked?.sources.some((source) =>
      sessionEntries(source).some((item) => item.id === row?.id)
    )
  )?.linked;
  const unchanged = { entry, name: null };
  if (!linked) return unchanged;
  const supplier = linked.suppliedBy.exercises;
  const entries = sessionEntries(supplier);
  const first = entries[0];
  if (!first || entries.some((item) => item.id === row?.id)) return unchanged;
  return {
    // The breakdown loads the rest of a session through this id, which the
    // exercises listed inside a session do not carry.
    entry: {
      ...first,
      ...(supplier.type === 'preset'
        ? { exercise_preset_entry_id: supplier.id }
        : {}),
    },
    name:
      linkedCopies(linked).find((copy) => copy.source === supplier)?.name ||
      null,
  };
}
