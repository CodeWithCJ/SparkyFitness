import { z } from 'zod';

// system.food_catalog_sources: one mass-imported food database (the BLS
// first), written only through the owner pool; the app role has SELECT alone.
export const foodCatalogSourcesSchema = z.object({
  source_key: z.string(),
  display_name: z.string(),
  version: z.string().nullable(),
  languages: z.array(z.string()),
  nutrient_dictionary: z.record(z.string(), z.unknown()),
  column_mapping: z.record(z.string(), z.unknown()),
  is_active: z.boolean(),
  release_meta: z.record(z.string(), z.unknown()),
  created_at: z.date(),
  updated_at: z.date(),
});

export type FoodCatalogSources = z.infer<typeof foodCatalogSourcesSchema>;
