import {
  FASTING_END_REASONS,
  FASTING_OUTCOMES,
  type FastingEndReason,
  type FastingOutcome,
  type FastingOutcomeFields,
} from '../schemas/api/FastingOutcome.api.zod.ts';

/** The "How did it go?" answers while a person is filling them in. */
export interface FastOutcomeForm {
  outcome: FastingOutcome | null;
  endReason: FastingEndReason | null;
  secondaryReasons: FastingEndReason[];
  difficulty: number | null;
  notes: string;
}

export const emptyFastOutcomeForm: FastOutcomeForm = {
  outcome: null,
  endReason: null,
  secondaryReasons: [],
  difficulty: null,
  notes: '',
};

type StoredOutcome = {
  outcome?: string | null;
  end_reason?: string | null;
  secondary_reasons?: string[] | null;
  difficulty?: number | null;
  notes?: string | null;
};

const asOutcome = (value: string | null | undefined): FastingOutcome | null =>
  FASTING_OUTCOMES.find((o) => o === value) ?? null;
const asReason = (value: string | null | undefined): FastingEndReason | null =>
  FASTING_END_REASONS.find((r) => r === value) ?? null;

/** Starts the form from what is stored on a fast. */
export function fastOutcomeFormFrom(
  fast: StoredOutcome | null | undefined
): FastOutcomeForm {
  if (!fast) return emptyFastOutcomeForm;
  return {
    outcome: asOutcome(fast.outcome),
    endReason: asReason(fast.end_reason),
    secondaryReasons: (fast.secondary_reasons ?? [])
      .map(asReason)
      .filter((r): r is FastingEndReason => r !== null),
    difficulty: fast.difficulty ?? null,
    notes: fast.notes ?? '',
  };
}

/** True when the person answered nothing, so a new fast sends no outcome fields. */
export function isFastOutcomeFormEmpty(form: FastOutcomeForm): boolean {
  return (
    form.outcome === null &&
    form.endReason === null &&
    form.secondaryReasons.length === 0 &&
    form.difficulty === null &&
    form.notes.trim() === ''
  );
}

/** The request fields for the form; empty answers are null so an edit clears them. */
export function fastOutcomePayload(
  form: FastOutcomeForm
): FastingOutcomeFields {
  const secondary = form.secondaryReasons.filter((r) => r !== form.endReason);
  return {
    outcome: form.outcome,
    end_reason: form.endReason,
    secondary_reasons: secondary.length > 0 ? secondary : null,
    difficulty: form.difficulty,
    notes: form.notes.trim() === '' ? null : form.notes.trim(),
  };
}
