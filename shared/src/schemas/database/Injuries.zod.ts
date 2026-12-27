import { z } from 'zod';

export const injuriesIdSchema = z.string();

export const injuriesSchema = z.object({
  id: injuriesIdSchema,
  user_id: z.string(),
  area: z.string(),
  side: z.string(),
  started_on: z.coerce.date(),
  recovered_on: z.coerce.date().nullable(),
  feeling: z.string().nullable(),
  note: z.string().nullable(),
  advice: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const injuriesInitializerSchema = injuriesSchema.partial({
  id: true,
  recovered_on: true,
  feeling: true,
  note: true,
  advice: true,
  created_at: true,
  updated_at: true,
});

export const injuriesMutatorSchema = injuriesSchema.partial();

export type InjuriesId = z.infer<typeof injuriesIdSchema>;
export type Injuries = z.infer<typeof injuriesSchema>;
export type InjuriesInitializer = z.infer<typeof injuriesInitializerSchema>;
export type InjuriesMutator = z.infer<typeof injuriesMutatorSchema>;
