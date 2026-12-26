import { create } from 'zustand';

/** The count the watch's wrist sensors have for the set being done (#2758). */
export interface LiveReps {
  sessionId: string;
  setId: string;
  reps: number;
  /** When the phone heard it, epoch ms. */
  at: number;
}

/** In memory only: a suggestion until the set is logged. */
export const useLiveRepsStore = create<{
  reading: LiveReps | null;
  record: (reading: LiveReps) => void;
  /** Forgets the count of any of these sets. */
  drop: (setIds: readonly string[]) => void;
}>((set) => ({
  reading: null,
  record: (reading) => set({ reading }),
  drop: (setIds) =>
    set((s) =>
      s.reading && setIds.includes(s.reading.setId) ? { reading: null } : s
    ),
}));

/**
 * The count for this set in this run of the workout, or null. A restarted
 * workout reuses its ids, so an older run's count does not match.
 */
export function liveRepsFor(
  reading: LiveReps | null,
  sessionId: string | null,
  startedAt: number | null,
  setId: string
): number | null {
  return reading != null &&
    reading.setId === setId &&
    reading.sessionId === sessionId &&
    startedAt != null &&
    reading.at >= startedAt
    ? reading.reps
    : null;
}
