import { strictestChatWriteMode, type ChatWriteMode } from '@workspace/shared';
import { log } from '../config/logging.js';
import aiCoachRepository from '../models/aiCoachRepository.js';
import chatRepository from '../models/chatRepository.js';
import { getChatWriteMode } from '../models/chatWriteModeRepository.js';

/** Told to the model for the stricter settings. Stable between turns. */
export const WRITE_MODE_PROMPTS: Readonly<
  Record<Exclude<ChatWriteMode, 'auto'>, string>
> = {
  ask: 'The user wants to allow every change, new entries included. The app shows the card: call the tool directly and do not also ask in text.',
  read_only:
    'Chat is set to read only. You cannot add, change or delete anything. If asked to, say so, and that they can change this in AI settings or the coach settings. Never claim something was saved.',
};

/**
 * How this turn may change data: the stricter of the signed-in person's
 * setting and the coach's. An answer to a card also follows the coach saved
 * with that reply, so leaving the coach out cannot loosen it. Read only when
 * the setting cannot be read.
 */
export async function resolveChatWriteMode(
  userId: string,
  coachId: string | null | undefined,
  continuedMessageId?: string
): Promise<ChatWriteMode> {
  try {
    const coachIds = new Set<string>(coachId ? [coachId] : []);
    if (continuedMessageId) {
      const saved = await chatRepository.getChatHistoryEntryById(
        continuedMessageId,
        userId
      );
      const stored = (saved?.metadata as { coach_id?: unknown } | undefined)
        ?.coach_id;
      if (typeof stored === 'string') coachIds.add(stored);
    }
    const coaches = await Promise.all(
      [...coachIds].map((id) => aiCoachRepository.getCoachById(userId, id))
    );
    return strictestChatWriteMode(
      await getChatWriteMode(userId),
      ...coaches.map((coach) => coach?.write_mode)
    );
  } catch (error) {
    log('warn', 'Could not read the chat write setting:', error);
    return 'read_only';
  }
}
