/** The two timestamps of a logged set, as any server or report returns them. */
export interface TimedSet {
  completed_at?: string | null;
  /** Missing on servers from before set starts, null when it was not recorded. */
  started_at?: string | null;
}

const toMs = (value: string | null | undefined): number | null => {
  if (value == null) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
};

/**
 * Seconds actually rested after `set` (#2840): from its completion to the start
 * of the set completed next in the workout. It belongs to the finished set, like
 * `rest_time`, whose planned rest also runs after the set.
 *
 * `workoutSets` holds every set of the workout, not just this exercise's, so an
 * exercise change or a superset partner is measured against the set that really
 * came next. Null when that set has no recorded start, when the order is unclear
 * (two sets completed at the same instant) or when it started before this one
 * was completed.
 */
export function measuredRestSeconds(
  set: TimedSet,
  workoutSets: readonly TimedSet[]
): number | null {
  const completed = toMs(set.completed_at);
  if (completed == null) return null;

  let next: { completed: number; started: number | null } | null = null;
  let completedTogether = 0;
  let nextTogether = false;
  for (const candidate of workoutSets) {
    const candidateCompleted = toMs(candidate.completed_at);
    if (candidateCompleted == null) continue;
    if (candidateCompleted === completed) {
      completedTogether++;
    } else if (candidateCompleted > completed) {
      if (next == null || candidateCompleted < next.completed) {
        next = {
          completed: candidateCompleted,
          started: toMs(candidate.started_at),
        };
        nextTogether = false;
      } else if (candidateCompleted === next.completed) {
        nextTogether = true;
      }
    }
  }

  if (completedTogether > 1 || nextTogether) return null;
  if (next?.started == null || next.started < completed) return null;
  return Math.round((next.started - completed) / 1000);
}
