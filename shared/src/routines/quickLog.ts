// The quick yes/no log beside "What affects me". What it adds is an ordinary
// daily routine, so there is no second habit store.

/** Offered until the person tracks something with the same name. */
export const QUICK_LOG_SUGGESTIONS = [
  'lateMeal',
  'screenInBed',
  'nap',
] as const;
export type QuickLogSuggestion = (typeof QUICK_LOG_SUGGESTIONS)[number];

/** A category needs a unit; a yes/no one never shows a number with it. */
export const ROUTINE_UNIT = 'yes/no';

/** The longest name a custom category can have. */
export const QUICK_LOG_NAME_MAX = 50;

export function quickLogRoutinePayload(name: string) {
  const trimmed = name.trim().slice(0, QUICK_LOG_NAME_MAX);
  return {
    name: trimmed,
    display_name: trimmed,
    measurement_type: ROUTINE_UNIT,
    frequency: 'Daily' as const,
    data_type: 'boolean' as const,
    is_routine: true,
    schedule_type: 'daily' as const,
  };
}

/** Whether a routine of this name already exists, ignoring case and spaces. */
export function hasRoutineNamed(
  routines: readonly { name: string; display_name: string | null }[],
  name: string
): boolean {
  const wanted = name.trim().toLocaleLowerCase();
  return routines.some((routine) =>
    [routine.name, routine.display_name ?? ''].some(
      (own) => own.trim().toLocaleLowerCase() === wanted
    )
  );
}
