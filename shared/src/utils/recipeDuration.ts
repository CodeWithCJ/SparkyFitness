import { RECIPE_LIMITS } from '../schemas/api/Recipe.api.zod.ts';

const ISO_DURATION =
  /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i;

const UNIT_MINUTES: ReadonlyArray<[RegExp, number]> = [
  [/^(d|day|days)$/i, 1440],
  [/^(h|hr|hrs|hour|hours)$/i, 60],
  [/^(m|min|mins|minute|minutes)$/i, 1],
  [/^(s|sec|secs|second|seconds)$/i, 1 / 60],
];

/**
 * Reads a recipe time as whole minutes, or `null` when it cannot be read.
 *
 * Accepts what recipe sources commonly store: an ISO 8601 duration
 * (`PT1H30M`, the schema.org Recipe form), a bare number of minutes, or
 * English phrases such as "1 hour 15 minutes" and "45 min". Values outside
 * 0 to `RECIPE_LIMITS.maxMinutes` are `null`, never clamped.
 */
export function parseRecipeDurationMinutes(value: unknown): number | null {
  let minutes: number | null = null;
  if (typeof value === 'number') {
    minutes = Number.isFinite(value) ? value : null;
  } else if (typeof value === 'string') {
    const text = value.trim();
    // A real time is short; a long string is refused before any scan.
    if (!text || text.length > 100) return null;
    const iso = ISO_DURATION.exec(text);
    if (iso && text.length > 1 && text.toUpperCase() !== 'PT') {
      const [, d, h, m, s] = iso;
      minutes =
        Number(d ?? 0) * 1440 +
        Number(h ?? 0) * 60 +
        Number(m ?? 0) +
        Number(s ?? 0) / 60;
    } else if (/^\d+(\.\d+)?$/.test(text)) {
      minutes = Number(text);
    } else {
      if (/-\s*\d/.test(text)) return null;
      const parts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/gi)];
      if (parts.length === 0) return null;
      let total = 0;
      for (const [, amount, unit] of parts) {
        const match = UNIT_MINUTES.find(([pattern]) =>
          pattern.test(unit ?? '')
        );
        if (!match) return null;
        total += Number(amount) * match[1];
      }
      minutes = total;
    }
  }
  if (minutes === null || !Number.isFinite(minutes)) return null;
  const rounded = Math.round(minutes);
  if (rounded < 0 || rounded > RECIPE_LIMITS.maxMinutes) return null;
  return rounded;
}
