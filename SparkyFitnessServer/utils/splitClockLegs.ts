import { SPLIT_CLOCK_KINDS } from '@workspace/shared';

const splitClockKindsSql = SPLIT_CLOCK_KINDS.map((kind) => `'${kind}'`).join(
  ', '
);

/**
 * True for an entry that is one part of a workout timed on the split clock
 *. Such a leg is run tired, between stations, so records, race
 * predictions and fitness estimates leave it out. Distance totals keep it.
 * The mark counts only when it sits on an entry of the same person, so a
 * detail written against someone else's workout excludes nothing.
 */
export function splitClockLegPredicateSql(entryAlias: string): string {
  return `EXISTS (
    SELECT 1 FROM public.exercise_entry_activity_details split_clock
    WHERE split_clock.exercise_preset_entry_id = ${entryAlias}.exercise_preset_entry_id
      AND split_clock.detail_type = 'wod_score'
      AND split_clock.detail_data->>'kind' IN (${splitClockKindsSql})
      AND EXISTS (
        SELECT 1 FROM public.exercise_entries marked
        WHERE marked.id = split_clock.exercise_entry_id
          AND marked.user_id = ${entryAlias}.user_id
      )
  )`;
}
