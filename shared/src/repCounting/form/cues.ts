import {
  FORM_CHECK_PRIORITY,
  FORM_EXERCISE_SPECS,
  type FormCheckId,
  type FormCheckStatus,
  type FormCue,
  type FormExercise,
} from './types.ts';

const LIVE_FAULT_HOLD_MS = 200;
const LIVE_FAULT_GAP_RESET_MS = 300;

/**
 * Selects at most one cue per rep, requiring live faults to persist for 200 ms
 * (reset by ok, unclear, or a >300 ms gap) and avoiding repeats on the very
 * next rep.
 */
export function createCueSelector(
  exercise: FormExercise,
  disabledChecks: ReadonlySet<FormCheckId>
) {
  const spec = FORM_EXERCISE_SPECS[exercise];
  const offSinceMs = new Map<FormCheckId, number>();
  const lastSeenMs = new Map<FormCheckId, number>();
  const offLatchedForRep = new Set<FormCheckId>();
  const maxOffAmountForRep = new Map<FormCheckId, number>();

  let currentRepIndex = 1;
  let prevRepCueId: FormCheckId | null = null;
  let repCueId: FormCheckId | null = null;
  let latestCue: FormCue | null = null;

  const resetForNextRep = (nextRep: number) => {
    currentRepIndex = nextRep;
    prevRepCueId = repCueId;
    repCueId = null;
    offLatchedForRep.clear();
    maxOffAmountForRep.clear();
  };

  return {
    getRepOffChecks(): {
      off: Set<FormCheckId>;
      amounts: Partial<Record<FormCheckId, number>>;
    } {
      const amounts: Partial<Record<FormCheckId, number>> = {};
      for (const id of offLatchedForRep) {
        amounts[id] = maxOffAmountForRep.get(id) ?? 0;
      }
      return { off: new Set(offLatchedForRep), amounts };
    },

    updateLive(
      timeMs: number,
      statuses: readonly FormCheckStatus[],
      amounts: ReadonlyMap<FormCheckId, number>,
      paused: boolean
    ): FormCue | null {
      if (paused) {
        offSinceMs.clear();
        return latestCue;
      }

      for (const status of statuses) {
        const checkSpec = spec.checks[status.id];
        if (
          !checkSpec ||
          checkSpec.timing !== 'live' ||
          disabledChecks.has(status.id)
        ) {
          continue;
        }
        const prevMs = lastSeenMs.get(status.id);
        if (prevMs !== undefined && timeMs - prevMs > LIVE_FAULT_GAP_RESET_MS) {
          offSinceMs.delete(status.id);
        }
        lastSeenMs.set(status.id, timeMs);

        if (status.state !== 'off') {
          offSinceMs.delete(status.id);
          continue;
        }

        const startMs = offSinceMs.get(status.id) ?? timeMs;
        offSinceMs.set(status.id, startMs);
        if (timeMs - startMs >= LIVE_FAULT_HOLD_MS) {
          offLatchedForRep.add(status.id);
          const amount = amounts.get(status.id) ?? 0;
          maxOffAmountForRep.set(
            status.id,
            Math.max(maxOffAmountForRep.get(status.id) ?? 0, amount)
          );
        }
      }

      if (repCueId === null) {
        for (const id of FORM_CHECK_PRIORITY) {
          if (id === prevRepCueId) continue;
          if (offLatchedForRep.has(id)) {
            latestCue = {
              rep: currentRepIndex,
              id,
              amount: maxOffAmountForRep.get(id) ?? 0,
            };
            repCueId = id;
            break;
          }
        }
      }

      return latestCue;
    },

    finalizeRep(
      repNumber: number,
      endOffChecks: readonly { id: FormCheckId; amount: number }[],
      paused: boolean
    ): FormCue | null {
      let chosen: FormCue | null = null;
      if (!paused && repCueId === null) {
        const candidates = new Map<FormCheckId, number>();
        for (const id of offLatchedForRep) {
          candidates.set(id, maxOffAmountForRep.get(id) ?? 0);
        }
        for (const item of endOffChecks) {
          if (!disabledChecks.has(item.id)) {
            candidates.set(item.id, item.amount);
          }
        }
        for (const id of FORM_CHECK_PRIORITY) {
          if (id === prevRepCueId) continue;
          const amount = candidates.get(id);
          if (amount !== undefined) {
            chosen = { rep: repNumber, id, amount };
            latestCue = chosen;
            repCueId = id;
            break;
          }
        }
      }
      resetForNextRep(repNumber + 1);
      return chosen;
    },

    getLatestCue(): FormCue | null {
      return latestCue;
    },
  };
}
