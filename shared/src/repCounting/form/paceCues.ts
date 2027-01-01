import type { SideRule } from '../types.ts';
import type { JointReadingsSnapshot } from './jointReadings.ts';

/**
 * Live cues for movements without written form checks: each rep is compared
 * with the person's own saved guide, how far it moved and how often reps came.
 * It says nothing about whether that guide showed good form.
 */
export const PACE_CUE_IDS = ['further', 'slower', 'faster'] as const;
export type PaceCueId = (typeof PACE_CUE_IDS)[number];

/** A rep this much shallower than the guide's is worth saying. */
const SHORT_RANGE = 0.8;
const TOO_FAST = 0.7;
const TOO_SLOW = 1.5;
/** A longer gap than this many reps is a rest, not a slow rep. */
const REST = 3;

export interface PaceGuide {
  range: { low: number; high: number };
  /** The usual time from one rep to the next. */
  repMs: number;
  sideRule: SideRule;
}

export function createPaceCoach(guide: PaceGuide) {
  const guideRange = guide.range.high - guide.range.low;
  let counted = 0;
  let short = 0;
  let lastRepMs: number | null = null;

  /** The cue for the frame just read, or null. `shortReps` is the counter's. */
  const update = (
    snapshot: JointReadingsSnapshot,
    shortReps: number
  ): PaceCueId | null => {
    const shallow = shortReps > short;
    short = shortReps;
    const rep = snapshot.reps.at(-1);
    if (!rep || rep.rep <= counted) return shallow ? 'further' : null;

    // Several reps confirmed at once have no timing of their own.
    const one = rep.rep === counted + 1;
    const gap = one && lastRepMs !== null ? snapshot.timeMs - lastRepMs : null;
    counted = rep.rep;
    lastRepMs = snapshot.timeMs;

    // With one arm or leg at a time the shared angle is only half the move.
    if (
      one &&
      guide.sideRule === 'together' &&
      rep.range !== null &&
      rep.range < guideRange * SHORT_RANGE
    ) {
      return 'further';
    }
    if (gap === null) return null;
    if (gap < guide.repMs * TOO_FAST) return 'slower';
    if (gap > guide.repMs * TOO_SLOW && gap < guide.repMs * REST) {
      return 'faster';
    }
    return null;
  };

  return { update };
}

export type PaceCoach = ReturnType<typeof createPaceCoach>;
