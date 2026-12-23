import { z } from 'zod';

// system.food_catalog_items: the foods of one imported database per release,
// written only through the owner pool; the app role has SELECT alone. The
// JSONB shapes (names, nutrients, household_measures) are defined by the
// import that fills them, so they stay unpinned here like bulk_imports.status.
export const foodCatalogItemsSchema = z.object({
  source_key: z.string(),
  external_id: z.string(),
  release_version: z.string(),
  names: z.unknown(),
  search_text: z.string(),
  nutrients: z.unknown(),
  basis: z.string(),
  household_measures: z.array(z.unknown()),
  group_code: z.string().nullable(),
});

export type FoodCatalogItems = z.infer<typeof foodCatalogItemsSchema>;
