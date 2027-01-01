import { z } from 'zod';

export const liveSharesIdSchema = z.string();

export const liveSharesSchema = z.object({
  id: liveSharesIdSchema,
  user_id: z.string(),
  token_hash: z.string(),
  activity: z.string(),
  show_trail: z.boolean(),
  created_at: z.coerce.date(),
  expires_at: z.coerce.date(),
  ended_at: z.coerce.date().nullable(),
  updated_at: z.coerce.date().nullable(),
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  paused: z.boolean(),
  elapsed_seconds: z.number().nullable(),
  distance_meters: z.number().nullable(),
  trail: z.array(
    z.object({ lat: z.number(), lon: z.number(), gap: z.boolean().optional() })
  ),
});

export const liveSharesInitializerSchema = liveSharesSchema.partial({
  id: true,
  show_trail: true,
  created_at: true,
  ended_at: true,
  updated_at: true,
  lat: true,
  lon: true,
  paused: true,
  elapsed_seconds: true,
  distance_meters: true,
  trail: true,
});

export const liveSharesMutatorSchema = liveSharesSchema.partial();

export type LiveSharesId = z.infer<typeof liveSharesIdSchema>;
export type LiveShares = z.infer<typeof liveSharesSchema>;
export type LiveSharesInitializer = z.infer<typeof liveSharesInitializerSchema>;
export type LiveSharesMutator = z.infer<typeof liveSharesMutatorSchema>;
