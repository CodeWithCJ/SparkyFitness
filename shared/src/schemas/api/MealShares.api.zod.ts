import { z } from 'zod';
import { parseChallengeInviteCode } from '../../challenges/client.ts';

/**
 * Sharing a copy of a saved meal with another person on the server (#meal-share).
 *
 * The owner makes a link; whoever opens it sees the meal and can add their own
 * copy to their library. The copy is theirs: the meal and every food it uses
 * that the owner made are copied, so they can change amounts, ingredients and
 * nutrition without touching the original. Public foods are linked, not copied.
 */

/** Share codes are 128-bit random values, base64url without padding (22 characters). */
export const mealShareCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{22}$/);

export const MEAL_SHARE_DEFAULT_DAYS = 14;
export const MEAL_SHARE_MAX_DAYS = 90;

export const createMealShareBodySchema = z.object({
  expires_in_days: z
    .number()
    .int()
    .min(1)
    .max(MEAL_SHARE_MAX_DAYS)
    .default(MEAL_SHARE_DEFAULT_DAYS),
});
export type CreateMealShareBody = z.input<typeof createMealShareBodySchema>;

/** The new link. The server keeps the code encrypted, so its owner can copy it again. */
/** Names one link generation, so stopping a link never ends a newer one. */
export const mealShareLinkIdSchema = z.string().regex(/^[0-9a-f]{16}$/);

export const mealShareLinkResponseSchema = z.object({
  code: mealShareCodeSchema,
  expires_at: z.string(),
  link_id: mealShareLinkIdSchema,
});
export type MealShareLinkResponse = z.infer<typeof mealShareLinkResponseSchema>;

/**
 * Whether the meal has a live link, and its code for the owner to copy again.
 * `code` is null for a link made before codes were kept.
 */
export const mealShareStatusResponseSchema = z.object({
  active: z.boolean(),
  expires_at: z.string().nullable(),
  code: mealShareCodeSchema.nullable(),
  link_id: mealShareLinkIdSchema.nullable(),
});
export type MealShareStatusResponse = z.infer<
  typeof mealShareStatusResponseSchema
>;

export const mealShareCodeBodySchema = z.object({
  code: mealShareCodeSchema,
});
export type MealShareCodeBody = z.input<typeof mealShareCodeBodySchema>;

export const mealSharePreviewItemSchema = z.object({
  kind: z.enum(['food', 'meal']),
  name: z.string(),
  brand: z.string().nullable(),
  quantity: z.number(),
  unit: z.string(),
  /** Energy of this ingredient at the given amount, when known. */
  calories: z.number().nullable(),
});
export type MealSharePreviewItem = z.infer<typeof mealSharePreviewItemSchema>;

/** What the person opening a link sees before adding the copy. */
export const mealSharePreviewResponseSchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  notes: z.string().nullable(),
  serving_size: z.number(),
  serving_unit: z.string(),
  total_servings: z.number(),
  /** The meal's first photo, when it has one. */
  image: z.string().nullable(),
  items: z.array(mealSharePreviewItemSchema),
  /** Foods the copy adds to the library (public foods are linked instead). */
  foods_to_copy: z.number().int(),
  /** Meals used as ingredients, copied along with the meal. */
  linked_meals: z.number().int(),
  expires_at: z.string(),
});
export type MealSharePreviewResponse = z.infer<
  typeof mealSharePreviewResponseSchema
>;

export const mealShareRedeemResponseSchema = z.object({
  meal_id: z.string(),
  name: z.string(),
  /** True when this link was already used and the earlier copy is returned. */
  already_added: z.boolean(),
});
export type MealShareRedeemResponse = z.infer<
  typeof mealShareRedeemResponseSchema
>;

/**
 * The code in whatever was pasted or opened: a whole share link, the part
 * after `#`, or the bare code. Same code shape as challenge invites.
 */
export function parseMealShareCode(text: string): string | null {
  return parseChallengeInviteCode(text);
}
