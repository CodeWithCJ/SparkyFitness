import { z } from 'zod';

/** Owner-only journal settings: custom reflection prompts (#4033). */
export const JournalUserSettingsSchema = z.object({
  user_id: z.string(),
  journal_prompts: z.array(z.string()).nullable(),
  updated_at: z.coerce.date(),
});

export const JournalUserSettingsInitializerSchema = z.object({
  user_id: z.string(),
  journal_prompts: z.array(z.string()).nullable().optional(),
  updated_at: z.coerce.date().optional(),
});

export type JournalUserSettings = z.infer<typeof JournalUserSettingsSchema>;
export type JournalUserSettingsInitializer = z.infer<
  typeof JournalUserSettingsInitializerSchema
>;

/** Table-name alias used by schema parity checks. */
export const journalUserSettingsSchema = JournalUserSettingsSchema;
