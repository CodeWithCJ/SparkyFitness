import { z } from 'zod';

/** Pictures placed inside a journal entry (#4033). */
export const JournalEntryPhotoSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  journal_entry_id: z.string().nullable(),
  file_path: z.string(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  caption: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const JournalEntryPhotoInitializerSchema = z.object({
  id: z.string().optional(),
  user_id: z.string(),
  journal_entry_id: z.string().nullable().optional(),
  file_path: z.string(),
  width: z.number().int().nullable().optional(),
  height: z.number().int().nullable().optional(),
  caption: z.string().nullable().optional(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export type JournalEntryPhoto = z.infer<typeof JournalEntryPhotoSchema>;
export type JournalEntryPhotoInitializer = z.infer<
  typeof JournalEntryPhotoInitializerSchema
>;

/** Table-name alias used by schema parity checks. */
export const journalEntryPhotosSchema = JournalEntryPhotoSchema;
