import type { RecipeStep } from '../schemas/api/Recipe.api.zod.ts';

/*
 * Cook mode helpers shared by the web and the app: the timer a step offers
 * and how a running timer reads.
 */

/** Longest timer cook mode offers (one day), so a stray number never runs for weeks. */
export const COOK_TIMER_MAX_SECONDS = 24 * 60 * 60;

const DURATION_PATTERN =
  /(?<![\d/.,])(\d+(?:[.,]\d+)?)(?!\s*\/)(?:\s*(?:-|–|to)\s*\d+(?:[.,]\d+)?)?\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/i;

const FOLLOW_ON_PARTS: readonly (readonly [RegExp, number])[] = [
  [/^\s*(?:,|and)?\s*(\d+)\s*(?:minutes?|mins?|m)\b/i, 60],
  [/^\s*(?:,|and)?\s*(\d+)\s*(?:seconds?|secs?|s)\b/i, 1],
];

/**
 * The first duration written in a step ("Bake for 20-25 minutes" gives 20
 * minutes, the earliest moment to check), in seconds, or null.
 */
export function durationInStepText(text: string): number | null {
  const match = DURATION_PATTERN.exec(text);
  if (!match) return null;
  const amount = Number(match[1]!.replace(',', '.'));
  if (!(amount > 0)) return null;
  const unit = match[2]!.toLowerCase();
  const factor = unit.startsWith('h') ? 3600 : unit.startsWith('s') ? 1 : 60;
  let seconds = Math.round(amount * factor);
  // "1 hour 30 minutes": add the smaller parts written straight after.
  let rest = text.slice(match.index + match[0].length);
  for (const [pattern, partFactor] of FOLLOW_ON_PARTS) {
    if (factor <= partFactor) continue;
    const part = pattern.exec(rest);
    if (!part) continue;
    seconds += Math.round(Number(part[1]!) * partFactor);
    rest = rest.slice(part[0].length);
  }
  return seconds > 0 && seconds <= COOK_TIMER_MAX_SECONDS ? seconds : null;
}

/** The timer a step offers: the one saved with it, else one read from its text. */
export function stepTimerSeconds(
  step: Pick<RecipeStep, 'text' | 'timer_seconds'>
): number | null {
  if (step.timer_seconds != null && step.timer_seconds > 0) {
    return Math.min(step.timer_seconds, COOK_TIMER_MAX_SECONDS);
  }
  return durationInStepText(step.text);
}

/** Seconds left as a clock: "4:05", or "1:02:09" from an hour. */
export function formatTimerClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${minutes}:${rest}`;
}

/** Seconds left on a timer that ends at `endsAt` (epoch ms), never below 0. */
export function timerSecondsLeft(endsAt: number, now: number): number {
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}
