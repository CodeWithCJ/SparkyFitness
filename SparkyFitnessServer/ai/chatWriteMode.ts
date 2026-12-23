import { effectiveChatWriteMode, type ChatWriteMode } from '@workspace/shared';
import { log } from '../config/logging.js';
import aiCoachRepository from '../models/aiCoachRepository.js';
import chatRepository from '../models/chatRepository.js';
import { getChatWriteMode } from '../models/chatWriteModeRepository.js';

/** Told to the model for the stricter settings. Stable between turns. */
export const WRITE_MODE_PROMPTS: Readonly<
  Record<Exclude<ChatWriteMode, 'ask_for_edit_delete'>, string>
> = {
  always_allow:
    'The user chose Always allow: do not ask them to confirm a change, in text or otherwise. Do what they asked, then say what changed, with the old and new values.',
  always_ask:
    'The user wants to allow every change, new entries included. The app shows the card: call the tool directly and do not also ask in text.',
  read_only:
    'Chat is set to read only. You cannot add, change or delete anything. If asked to, say so, and that they can change this in AI settings or the coach settings. Never claim something was saved.',
};

/**
 * The coach a turn runs as. An answer to a card runs as the coach saved with
 * that reply, not the one the client names, so it cannot be switched.
 */
export async function resolveTurnCoachId(
  userId: string,
  coachId: string | null | undefined,
  answeredMessageId: string | undefined
): Promise<string | null | undefined> {
  if (!answeredMessageId) return coachId;
  const saved = await chatRepository.getChatHistoryEntryById(
    answeredMessageId,
    userId
  );
  if (!saved) return coachId;
  const stored = (saved.metadata as { coach_id?: unknown } | undefined)
    ?.coach_id;
  return typeof stored === 'string' ? stored : null;
}

/**
 * How this turn may change data: the coach's own choice, else the signed-in
 * person's setting. Read only when the setting cannot be read.
 */
export async function resolveChatWriteMode(
  userId: string,
  coachId: string | null | undefined
): Promise<ChatWriteMode> {
  try {
    const coach = coachId
      ? await aiCoachRepository.getCoachById(userId, coachId)
      : undefined;
    return effectiveChatWriteMode(
      await getChatWriteMode(userId),
      coach?.write_mode
    );
  } catch (error) {
    log('warn', 'Could not read the chat write setting:', error);
    return 'read_only';
  }
}
