import { z } from 'zod';

/** How Sparky chat may change data, loosest first. */
export const CHAT_WRITE_MODES = ['auto', 'ask', 'read_only'] as const;
export const chatWriteModeSchema = z.enum(CHAT_WRITE_MODES);
export type ChatWriteMode = z.infer<typeof chatWriteModeSchema>;

/** A coach can only be stricter; null means the same as the person's setting. */
export const COACH_WRITE_MODES = ['ask', 'read_only'] as const;
export const coachWriteModeSchema = z.enum(COACH_WRITE_MODES);
export type CoachWriteMode = z.infer<typeof coachWriteModeSchema>;

export function strictestChatWriteMode(
  ...modes: (ChatWriteMode | null | undefined)[]
): ChatWriteMode {
  const rank = Math.max(
    0,
    ...modes.map((mode) => (mode ? CHAT_WRITE_MODES.indexOf(mode) : 0))
  );
  return CHAT_WRITE_MODES[rank] ?? 'auto';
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
