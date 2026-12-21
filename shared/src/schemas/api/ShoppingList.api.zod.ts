import { z } from 'zod';

/** Limits the server enforces and both apps show. */
export const SHOPPING_LIST_LIMITS = {
  maxItems: 500,
  maxItemsPerAdd: 100,
  nameMaxLength: 200,
  unitMaxLength: 40,
  maxQuantity: 999999,
} as const;

const name = z.string().trim().min(1).max(SHOPPING_LIST_LIMITS.nameMaxLength);
const unit = z
  .string()
  .trim()
  .max(SHOPPING_LIST_LIMITS.unitMaxLength)
  .transform((value) => (value === '' ? null : value))
  .nullable();
const quantity = z
  .number()
  .transform((value) => Math.round(value * 1000) / 1000)
  .pipe(z.number().positive().max(SHOPPING_LIST_LIMITS.maxQuantity))
  .nullable();

/** A line on the shopping list as the API returns it. */
export const shoppingListItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  checked: z.boolean(),
  food_id: z.string().nullable(),
  meal_id: z.string().nullable(),
  /** The recipe it came from, while that meal still exists and is visible. */
  meal_name: z.string().nullable(),
  created_at: z.string(),
});
export type ShoppingListItem = z.infer<typeof shoppingListItemSchema>;

export const shoppingListResponseSchema = z.object({
  items: z.array(shoppingListItemSchema),
});
export type ShoppingListResponse = z.infer<typeof shoppingListResponseSchema>;

/** A line to add; one with the same food or name and unit is added to. */
export const newShoppingListItemSchema = z.object({
  name,
  quantity: quantity.optional(),
  unit: unit.optional(),
  food_id: z.string().uuid().nullable().optional(),
  meal_id: z.string().uuid().nullable().optional(),
});
export type NewShoppingListItem = z.infer<typeof newShoppingListItemSchema>;

export const addShoppingListItemsBodySchema = z.object({
  items: z
    .array(newShoppingListItemSchema)
    .min(1)
    .max(SHOPPING_LIST_LIMITS.maxItemsPerAdd),
});
export type AddShoppingListItemsBody = z.infer<
  typeof addShoppingListItemsBodySchema
>;

/** Adds a recipe's ingredients for this many servings (default its yield). */
export const addMealToShoppingListBodySchema = z.object({
  meal_id: z.string().uuid(),
  servings: z.number().positive().max(99).optional(),
});
export type AddMealToShoppingListBody = z.infer<
  typeof addMealToShoppingListBodySchema
>;

export const updateShoppingListItemBodySchema = z
  .object({
    name: name.optional(),
    quantity: quantity.optional(),
    unit: unit.optional(),
    checked: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Nothing to change',
  });
export type UpdateShoppingListItemBody = z.infer<
  typeof updateShoppingListItemBodySchema
>;

export const SHOPPING_LIST_ERROR_CODES = [
  'LIST_FULL',
  'MEAL_NOT_FOUND',
  'ITEM_NOT_FOUND',
  'QUANTITY_TOO_LARGE',
  'INGREDIENT_UNAVAILABLE',
] as const;
export type ShoppingListErrorCode = (typeof SHOPPING_LIST_ERROR_CODES)[number];
