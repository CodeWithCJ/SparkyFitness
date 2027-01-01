import type { FormCheckId, FormRepResult, FormSummary } from './types.ts';

/**
 * Builds an ids-and-numbers summary of a finished form set.
 * Never produces user-facing prose.
 */
export function buildFormSummary(
  reps: readonly FormRepResult[],
  activeChecks: readonly FormCheckId[],
  clearlySeenChecks: ReadonlySet<FormCheckId>
): FormSummary {
  let steadyUntilRep = 0;
  let sawFault = false;
  const offReps: FormSummary['offReps'] = [];

  for (const rep of reps) {
    if (rep.off.length === 0) {
      if (!sawFault) steadyUntilRep = rep.rep;
    } else {
      sawFault = true;
      for (const check of rep.off) {
        offReps.push({
          rep: rep.rep,
          check,
          amount: rep.offAmounts[check] ?? 0,
        });
      }
    }
  }

  const lastRep = reps.at(-1);
  const lastRepSpeedChange =
    lastRep && lastRep.speedVsFirst !== null ? lastRep.speedVsFirst - 1 : null;

  const unclearChecks = activeChecks.filter((id) => !clearlySeenChecks.has(id));

  return {
    steadyUntilRep,
    offReps,
    lastRepSpeedChange,
    unclearChecks,
  };
}
