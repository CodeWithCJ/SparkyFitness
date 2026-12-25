import { z } from 'zod';

export const accountRecoveryCodesSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  code_hash: z.string(),
  used_at: z.date().nullable(),
  created_at: z.date(),
});

export type AccountRecoveryCodes = z.infer<typeof accountRecoveryCodesSchema>;
