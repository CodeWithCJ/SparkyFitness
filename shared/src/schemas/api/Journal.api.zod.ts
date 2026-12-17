import { z } from 'zod/v4';
import { JournalCategorySchema } from '../database/JournalEntry.zod.ts';

const journalDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');

export const JOURNAL_ENTRY_TEXT_MAX_LENGTH = 10000;
export const JOURNAL_MAX_RANGE_DAYS = 367;
export const JOURNAL_LIST_MAX_LIMIT = 200;

const journalEntryTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(JOURNAL_ENTRY_TEXT_MAX_LENGTH);

export const CreateJournalEntryRequestSchema = z
  .object({
    entry_date: journalDateSchema,
    category: JournalCategorySchema.default('general'),
    entry_text: journalEntryTextSchema,
  })
  .strict();

export type CreateJournalEntryRequest = z.infer<
  typeof CreateJournalEntryRequestSchema
>;

export const UpdateJournalEntryRequestSchema = z
  .object({
    entry_date: journalDateSchema.optional(),
    category: JournalCategorySchema.optional(),
    entry_text: journalEntryTextSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.entry_date !== undefined ||
      value.category !== undefined ||
      value.entry_text !== undefined,
    'At least one of entry_date, category or entry_text is required.'
  );

export type UpdateJournalEntryRequest = z.infer<
  typeof UpdateJournalEntryRequestSchema
>;

export const JournalEntriesQuerySchema = z
  .object({
    startDate: journalDateSchema,
    endDate: journalDateSchema,
    category: JournalCategorySchema.optional(),
    search: z.string().trim().max(200).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(JOURNAL_LIST_MAX_LIMIT)
      .optional(),
    cursor: z.string().trim().min(1).max(1000).optional(),
    // React Native's fetch appends a cache-busting query key when asked.
    _: z.string().optional(),
  })
  .strict();

export type JournalEntriesQuery = z.infer<typeof JournalEntriesQuerySchema>;

export const JournalEntryResponseSchema = z.object({
  id: z.string(),
  entry_date: journalDateSchema,
  category: JournalCategorySchema,
  entry_text: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type JournalEntryResponse = z.infer<typeof JournalEntryResponseSchema>;

export const JournalEntriesListResponseSchema = z.object({
  entries: z.array(JournalEntryResponseSchema),
  nextCursor: z.string().nullable(),
});

export type JournalEntriesListResponse = z.infer<
  typeof JournalEntriesListResponseSchema
>;
