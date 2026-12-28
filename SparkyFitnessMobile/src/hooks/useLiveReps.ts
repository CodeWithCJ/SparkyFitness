import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import { liveRepsFor, useLiveRepsStore } from '../stores/liveRepsStore';

/** The watch's rep count for this set of the live workout, or null. */
export function useLiveReps(setId: string): number | null {
  const reading = useLiveRepsStore((s) => s.reading);
  const sessionId = useActiveWorkoutStore((s) => s.sessionId);
  const startedAt = useActiveWorkoutStore((s) => s.startedAt);
  return liveRepsFor(reading, sessionId, startedAt, setId);
}
