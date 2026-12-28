import { z } from 'zod';

/** Instance-wide admin-only custom HTTP/JSON food source (#2455). */
export const customFoodSourceConfigSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  search_url_template: z.string(),
  method: z.string(),
  headers_ciphertext: z.string().nullable(),
  headers_iv: z.string().nullable(),
  headers_auth_tag: z.string().nullable(),
  body_template: z.string().nullable(),
  results_path: z.string(),
  field_map: z.record(z.string(), z.unknown()),
  nutrition_basis: z.string(),
  updated_by_user_id: z.string().nullable(),
  updated_at: z.coerce.date(),
});

export type CustomFoodSourceConfigRow = z.infer<
  typeof customFoodSourceConfigSchema
>;
