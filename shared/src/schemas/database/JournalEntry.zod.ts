import { z } from 'zod';

/** Categories for general daily/weekly journal notes (#4033). */
export const JOURNAL_CATEGORIES = [
  'diet',
  'weight',
  'exercise',
  'general',
] as const;

export const JournalCategorySchema = z.enum(JOURNAL_CATEGORIES);
export type JournalCategory = z.infer<typeof JournalCategorySchema>;

export const JournalEntrySchema = z.object({
  id: z.string(),
  user_id: z.string(),
  entry_date: z.string(),
  category: JournalCategorySchema,
  entry_text: z.string(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const JournalEntryInitializerSchema = z.object({
  id: z.string().optional(),
  user_id: z.string(),
  entry_date: z.string(),
  category: JournalCategorySchema.default('general'),
  entry_text: z.string(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export type JournalEntry = z.infer<typeof JournalEntrySchema>;
export type JournalEntryInitializer = z.infer<
  typeof JournalEntryInitializerSchema
>;
