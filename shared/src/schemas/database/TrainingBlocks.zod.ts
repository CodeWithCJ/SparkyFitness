import { z } from 'zod';

export const trainingBlocksIdSchema = z.string();

export const trainingBlocksSchema = z.object({
  id: trainingBlocksIdSchema,
  user_id: z.string(),
  position: z.number(),
  kind: z.enum(['program', 'race']),
  program_id: z.string().nullable(),
  race_distance: z.enum(['5k', '10k', 'half', 'marathon']).nullable(),
  start_level: z.enum(['new', 'some', 'regular', 'experienced']).nullable(),
  start_date: z.coerce.date(),
  end_date: z.coerce.date(),
  run_days: z.array(z.number()),
  lifting_days: z.array(z.number()),
  status: z.enum(['waiting', 'started', 'skipped']),
  started_program_id: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const trainingBlocksInitializerSchema = trainingBlocksSchema.partial({
  id: true,
  program_id: true,
  race_distance: true,
  start_level: true,
  run_days: true,
  lifting_days: true,
  status: true,
  started_program_id: true,
  created_at: true,
  updated_at: true,
});

export const trainingBlocksMutatorSchema = trainingBlocksSchema.partial();

export type TrainingBlocks = z.infer<typeof trainingBlocksSchema>;
export type TrainingBlocksInitializer = z.infer<
  typeof trainingBlocksInitializerSchema
>;
export type TrainingBlocksMutator = z.infer<typeof trainingBlocksMutatorSchema>;
