import { z } from 'zod';

export const childAccountParentsSchema = z.object({
  id: z.string(),
  child_user_id: z.string(),
  parent_user_id: z.string().nullable(),
  parent_email: z.string(),
  status: z.enum(['pending', 'accepted', 'active']),
  created_at: z.date(),
  accepted_at: z.date().nullable(),
});

export type ChildAccountParents = z.infer<typeof childAccountParentsSchema>;
