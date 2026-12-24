import { z } from 'zod/v4';
import {
  DEFAULT_JOURNAL_CATEGORY,
  JournalCategorySchema,
} from '../database/JournalEntry.zod.ts';
import { clientRequestIdSchema } from './ClientRequestId.api.zod.ts';

const journalDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.')
  .refine((value) => {
    const parts = value.split('-').map(Number);
    const year = parts[0] ?? 0;
    const month = parts[1] ?? 0;
    const day = parts[2] ?? 0;
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, 'Date must be a real calendar date.');

const journalTimeSchema = z
  .string()
  .regex(
    /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/,
    'Time must be in HH:MM format.'
  )
  .transform((value) => value.slice(0, 5));

export const JOURNAL_ENTRY_TEXT_MAX_LENGTH = 50000;
export const JOURNAL_ENTRY_TITLE_MAX_LENGTH = 200;
export const JOURNAL_MAX_TAGS = 20;
export const JOURNAL_TAG_MAX_LENGTH = 40;
export const JOURNAL_MAX_PHOTOS = 8;
export const JOURNAL_MAX_RANGE_DAYS = 1100;
export const JOURNAL_LIST_MAX_LIMIT = 200;
export const JOURNAL_MAX_PROMPTS = 20;
export const JOURNAL_PROMPT_MAX_LENGTH = 200;

/** Markdown links to stored journal pictures use this path. */
export const JOURNAL_PHOTO_PATH_PREFIX = '/api/v2/journal/photos/file/';

const journalEntryTextSchema = z
  .string()
  .trim()
  .max(JOURNAL_ENTRY_TEXT_MAX_LENGTH);

const journalEntryTitleSchema = z
  .string()
  .trim()
  .max(JOURNAL_ENTRY_TITLE_MAX_LENGTH);

const journalTagSchema = z.string().trim().min(1).max(JOURNAL_TAG_MAX_LENGTH);

const journalTagsSchema = z
  .array(journalTagSchema)
  .max(JOURNAL_MAX_TAGS)
  .transform((tags) => [...new Set(tags)]);

const journalPhotoInputSchema = z
  .object({
    id: z.string().uuid(),
    width: z.number().int().min(1).max(20000).nullable().optional(),
    height: z.number().int().min(1).max(20000).nullable().optional(),
  })
  .strict();

export type JournalPhotoInput = z.infer<typeof journalPhotoInputSchema>;

export const CreateJournalEntryRequestSchema = z
  .object({
    entry_date: journalDateSchema,
    entry_time: journalTimeSchema.default('12:00'),
    category: JournalCategorySchema.default(DEFAULT_JOURNAL_CATEGORY),
    title: journalEntryTitleSchema.default(''),
    entry_text: journalEntryTextSchema.default(''),
    tags: journalTagsSchema.default([]),
    is_draft: z.boolean().default(false),
    photos: z
      .array(journalPhotoInputSchema)
      .max(JOURNAL_MAX_PHOTOS)
      .default([]),
    // Replay key from the mobile offline queue; a repeat answers the first row.
    client_id: clientRequestIdSchema.optional(),
  })
  .strict()
  .refine(
    (value) => value.title.length > 0 || value.entry_text.length > 0,
    'Add a title or some text.'
  );

export type CreateJournalEntryRequest = z.infer<
  typeof CreateJournalEntryRequestSchema
>;

export const UpdateJournalEntryRequestSchema = z
  .object({
    entry_date: journalDateSchema.optional(),
    entry_time: journalTimeSchema.optional(),
    category: JournalCategorySchema.optional(),
    title: journalEntryTitleSchema.optional(),
    entry_text: journalEntryTextSchema.optional(),
    tags: journalTagsSchema.optional(),
    is_draft: z.boolean().optional(),
    photos: z.array(journalPhotoInputSchema).max(JOURNAL_MAX_PHOTOS).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.entry_date !== undefined ||
      value.entry_time !== undefined ||
      value.category !== undefined ||
      value.title !== undefined ||
      value.entry_text !== undefined ||
      value.tags !== undefined ||
      value.is_draft !== undefined ||
      value.photos !== undefined,
    'At least one field is required.'
  );

export type UpdateJournalEntryRequest = z.infer<
  typeof UpdateJournalEntryRequestSchema
>;

export const JournalEntryStatusFilterSchema = z.enum([
  'all',
  'published',
  'drafts',
]);
export type JournalEntryStatusFilter = z.infer<
  typeof JournalEntryStatusFilterSchema
>;

export const JournalEntriesQuerySchema = z
  .object({
    startDate: journalDateSchema,
    endDate: journalDateSchema,
    category: JournalCategorySchema.optional(),
    tag: journalTagSchema.optional(),
    status: JournalEntryStatusFilterSchema.optional(),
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

export const JournalPhotoResponseSchema = z.object({
  id: z.string(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  caption: z.string().nullable(),
  created_at: z.string(),
});

export type JournalPhotoResponse = z.infer<typeof JournalPhotoResponseSchema>;

export const JournalEntryResponseSchema = z.object({
  id: z.string(),
  entry_date: journalDateSchema,
  entry_time: journalTimeSchema,
  category: JournalCategorySchema,
  title: z.string(),
  entry_text: z.string(),
  tags: z.array(z.string()),
  is_draft: z.boolean(),
  photos: z.array(JournalPhotoResponseSchema),
  created_at: z.string(),
  updated_at: z.string(),
  client_id: z.string().nullable().optional(),
});

export type JournalEntryResponse = z.infer<typeof JournalEntryResponseSchema>;

export const JournalEntriesListResponseSchema = z.object({
  entries: z.array(JournalEntryResponseSchema),
  nextCursor: z.string().nullable(),
});

export type JournalEntriesListResponse = z.infer<
  typeof JournalEntriesListResponseSchema
>;

export const JournalStatsQuerySchema = z
  .object({
    today: journalDateSchema,
    _: z.string().optional(),
  })
  .strict();

export type JournalStatsQuery = z.infer<typeof JournalStatsQuerySchema>;

export const JournalStatsResponseSchema = z.object({
  totalEntries: z.number().int().nonnegative(),
  draftCount: z.number().int().nonnegative(),
  weekEntries: z.number().int().nonnegative(),
  streakDays: z.number().int().nonnegative(),
  wordsWritten: z.number().int().nonnegative(),
  photoCount: z.number().int().nonnegative(),
  categories: z.array(
    z.object({
      category: JournalCategorySchema,
      count: z.number().int().nonnegative(),
    })
  ),
  tags: z.array(
    z.object({
      tag: z.string(),
      count: z.number().int().nonnegative(),
    })
  ),
  last30Days: z.array(
    z.object({
      date: journalDateSchema,
      count: z.number().int().nonnegative(),
    })
  ),
});

export type JournalStatsResponse = z.infer<typeof JournalStatsResponseSchema>;

export const JournalPhotoUploadResponseSchema = JournalPhotoResponseSchema;

const journalPromptSchema = z
  .string()
  .trim()
  .min(1)
  .max(JOURNAL_PROMPT_MAX_LENGTH);

const journalPromptsArraySchema = z
  .array(journalPromptSchema)
  .max(JOURNAL_MAX_PROMPTS)
  .transform((prompts) => [...new Set(prompts)]);

/** A custom prompt list, or null to use the built-in localized prompts. */
export const JournalPromptsSchema = z
  .object({
    prompts: journalPromptsArraySchema.nullable(),
  })
  .strict();

export type JournalPrompts = z.infer<typeof JournalPromptsSchema>;

export const JournalPromptsResponseSchema = z.object({
  prompts: z.array(z.string()).nullable(),
});

export type JournalPromptsResponse = z.infer<
  typeof JournalPromptsResponseSchema
>;
