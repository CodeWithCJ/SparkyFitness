import { z } from 'zod';

/** Standard entry types offered as suggestions for journal notes (#4033). */
export const JOURNAL_CATEGORIES = [
  'reflection',
  'fitness',
  'nutrition',
  'wellness',
  'general',
] as const;

export type JournalStandardCategory = (typeof JOURNAL_CATEGORIES)[number];

export const DEFAULT_JOURNAL_CATEGORY: JournalStandardCategory = 'reflection';

/** Entry types are free text: a standard key or a custom name. */
export const JOURNAL_CATEGORY_MAX_LENGTH = 40;

export const JournalCategorySchema = z
  .string()
  .trim()
  .min(1)
  .max(JOURNAL_CATEGORY_MAX_LENGTH);

export type JournalCategory = z.infer<typeof JournalCategorySchema>;

export function isJournalStandardCategory(
  value: string
): value is JournalStandardCategory {
  return (JOURNAL_CATEGORIES as readonly string[]).includes(value);
}

export const JournalEntrySchema = z.object({
  id: z.string(),
  user_id: z.string(),
  entry_date: z.string(),
  entry_time: z.string(),
  category: JournalCategorySchema,
  title: z.string(),
  entry_text: z.string(),
  tags: z.array(z.string()),
  is_draft: z.boolean(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  client_id: z.string().nullable(),
});

export const JournalEntryInitializerSchema = z.object({
  id: z.string().optional(),
  user_id: z.string(),
  entry_date: z.string(),
  entry_time: z.string().optional(),
  category: JournalCategorySchema.default(DEFAULT_JOURNAL_CATEGORY),
  title: z.string().optional(),
  entry_text: z.string(),
  tags: z.array(z.string()).optional(),
  is_draft: z.boolean().optional(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
  client_id: z.string().nullable().optional(),
});

export type JournalEntry = z.infer<typeof JournalEntrySchema>;
export type JournalEntryInitializer = z.infer<
  typeof JournalEntryInitializerSchema
>;

/** Table-name alias used by schema parity checks. */
export const journalEntriesSchema = JournalEntrySchema;
