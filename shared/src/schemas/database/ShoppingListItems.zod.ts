import { z } from 'zod';

export const shoppingListItemsIdSchema = z.string();

export const shoppingListItemsSchema = z.object({
  id: shoppingListItemsIdSchema,
  user_id: z.string(),
  name: z.string(),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  checked: z.boolean(),
  food_id: z.string().nullable(),
  meal_id: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const shoppingListItemsInitializerSchema = z.object({
  id: shoppingListItemsIdSchema.optional(),
  user_id: z.string(),
  name: z.string(),
  quantity: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
  checked: z.boolean().optional(),
  food_id: z.string().nullable().optional(),
  meal_id: z.string().nullable().optional(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export const shoppingListItemsMutatorSchema = z.object({
  id: shoppingListItemsIdSchema.optional(),
  user_id: z.string().optional(),
  name: z.string().optional(),
  quantity: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
  checked: z.boolean().optional(),
  food_id: z.string().nullable().optional(),
  meal_id: z.string().nullable().optional(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export type ShoppingListItemsId = z.infer<typeof shoppingListItemsIdSchema>;
export type ShoppingListItems = z.infer<typeof shoppingListItemsSchema>;
export type ShoppingListItemsInitializer = z.infer<
  typeof shoppingListItemsInitializerSchema
>;
export type ShoppingListItemsMutator = z.infer<
  typeof shoppingListItemsMutatorSchema
>;
