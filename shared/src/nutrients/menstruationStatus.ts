import { z } from 'zod';

/**
 * Optional profile setting for women (`profiles.menstruation_status`), read
 * only by the reference-value options (D-A-CH, EFSA) for the iron target.
 * Not set (null) falls back to age, like RDA Standard.
 */
export const MENSTRUATION_STATUSES = [
  'menstruating',
  'not_menstruating',
  'postmenopausal',
] as const;

export type MenstruationStatus = (typeof MENSTRUATION_STATUSES)[number];

export const menstruationStatusSchema = z.enum(MENSTRUATION_STATUSES);

export function isMenstruationStatus(
  value: unknown
): value is MenstruationStatus {
  return menstruationStatusSchema.safeParse(value).success;
}
