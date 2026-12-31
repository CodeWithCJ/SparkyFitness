import { z } from 'zod';

export const sparkyChatsSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  account_user_id: z.string(),
  title: z.string().nullable(),
  is_original: z.boolean(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const sparkyChatsInitializerSchema = z.object({
  id: z.string().optional(),
  user_id: z.string(),
  account_user_id: z.string(),
  title: z.string().optional().nullable(),
  is_original: z.boolean().optional(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export const sparkyChatsMutatorSchema = sparkyChatsInitializerSchema.partial();

export type SparkyChats = z.infer<typeof sparkyChatsSchema>;
export type SparkyChatsInitializer = z.infer<
  typeof sparkyChatsInitializerSchema
>;
export type SparkyChatsMutator = z.infer<typeof sparkyChatsMutatorSchema>;
