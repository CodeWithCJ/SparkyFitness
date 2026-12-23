import { z } from 'zod';

/** How Sparky chat may change data. */
export const CHAT_WRITE_MODES = [
  'always_allow',
  'ask_for_edit_delete',
  'always_ask',
  'read_only',
] as const;
export const chatWriteModeSchema = z.enum(CHAT_WRITE_MODES);
export type ChatWriteMode = z.infer<typeof chatWriteModeSchema>;

/** A coach takes the same modes; null means the same as the person's setting. */
export const COACH_WRITE_MODES = CHAT_WRITE_MODES;
export const coachWriteModeSchema = chatWriteModeSchema;
export type CoachWriteMode = ChatWriteMode;

/** A coach's own choice applies in its chat, else the person's setting. */
export function effectiveChatWriteMode(
  personMode: ChatWriteMode,
  coachMode: ChatWriteMode | null | undefined
): ChatWriteMode {
  return coachMode ?? personMode;
}

export const chatWriteModeResponseSchema = z.object({
  mode: chatWriteModeSchema,
});
export type ChatWriteModeResponse = z.infer<typeof chatWriteModeResponseSchema>;

export const updateChatWriteModeRequestSchema = z.strictObject({
  mode: chatWriteModeSchema,
});
export type UpdateChatWriteModeRequest = z.infer<
  typeof updateChatWriteModeRequestSchema
>;
