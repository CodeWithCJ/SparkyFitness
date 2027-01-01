import { ValidationError } from './errors.js';

// A full 24 hours at 30-second epochs, including unusually long recordings.
export const MAX_SLEEP_STAGES_PER_ENTRY = 2880;

export function assertSleepStageCount(count: number): void {
  if (count > MAX_SLEEP_STAGES_PER_ENTRY) {
    throw new ValidationError(
      `A sleep entry can have at most ${MAX_SLEEP_STAGES_PER_ENTRY} stages.`
    );
  }
}
