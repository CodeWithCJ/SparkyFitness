import { z } from 'zod';

export const mealCopyOperationsSchema = z.object({
  user_id: z.string().uuid(),
  client_id: z.string().uuid(),
  request_hash: z.string().nullable(),
  copied: z.number().int().nonnegative(),
  skipped_empty: z.number().int().nonnegative(),
});
