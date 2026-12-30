import { z } from 'zod';

export const SPARKY_CHAT_TITLE_MAX_LENGTH = 100;

/** The original chat has no ID of its own; its routes take this instead. */
export const ORIGINAL_SPARKY_CHAT = 'original';

export const sparkyChatSummarySchema = z.object({
  /** null is the original chat: leave `chatId` out to read or write it. */
  id: z.uuid().nullable(),
  /** The name it was given, else the start of its first message. null when that has no text. */
  title: z.string().nullable(),
  last_message_at: z.iso.datetime(),
});
export type SparkyChatSummary = z.infer<typeof sparkyChatSummarySchema>;

/** Newest first. A chat without messages is left out. */
export const sparkyChatsResponseSchema = z.object({
  chats: z.array(sparkyChatSummarySchema),
});
export type SparkyChatsResponse = z.infer<typeof sparkyChatsResponseSchema>;

export const createSparkyChatResponseSchema = z.object({ id: z.uuid() });
export type CreateSparkyChatResponse = z.infer<
  typeof createSparkyChatResponseSchema
>;

export const renameSparkyChatBodySchema = z.object({
  title: z.string().trim().min(1).max(SPARKY_CHAT_TITLE_MAX_LENGTH),
});
export type RenameSparkyChatBody = z.infer<typeof renameSparkyChatBodySchema>;
