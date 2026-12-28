import { z } from 'zod';

export const childAccountsSchema = z.object({
  child_user_id: z.string(),
  ends_at: z.date(),
  dob_editable_until: z.date(),
  created_by: z.string().nullable(),
  created_at: z.date(),
});

export type ChildAccounts = z.infer<typeof childAccountsSchema>;
