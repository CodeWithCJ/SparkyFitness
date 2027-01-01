import { apiCall } from '@/api/api';
import { forProfile } from '@/utils/forProfile';
import { isTurnRunning, waitUntilTurnEnds } from '@/utils/chatTurn';
import { error } from '@/utils/logging';
import { Message } from '@/types/Chatbot_types';

export interface UserPreferences {
  auto_clear_history: 'never' | '7days' | 'all';
  logging_level: 'INFO' | 'DEBUG' | 'WARN' | 'ERROR';
}

interface ChatHistory extends Message {
  message_type: string;
  created_at: string;
}

export const loadUserPreferences = async (): Promise<UserPreferences> => {
  const data = await apiCall(`/user-preferences`, {
    method: 'GET',
  });
  return (
    data || {
      auto_clear_history: 'never',
      logging_level: 'WARN',
    }
  );
};

export const loadChatHistory = async (
  profileId: string,
  autoClearHistory: string,
  coachId: string | null = null,
  /** null is the original chat. */
  chatId: string | null = null
): Promise<Message[]> => {
  const params = new URLSearchParams({
    autoClearHistory,
  });
  // A coach's thread is not a chat; the server refuses both together.
  if (coachId) params.set('coachId', coachId);
  else if (chatId) params.set('chatId', chatId);
  const data: ChatHistory[] = await apiCall(
    `/chat/sparky-chat-history?${params.toString()}`,
    {
      method: 'GET',
      headers: forProfile(profileId),
    }
  );

  return (data || []).map((item) => {
    const timestamp = new Date(item.created_at);
    if (isNaN(timestamp.getTime())) {
      error('ERROR', `Invalid timestamp from DB: ${item.created_at}`);
    }
    return {
      id: item.id,
      content: item.content,
      isUser: item.message_type === 'user',
      timestamp: timestamp,
      metadata: item.metadata,
      parts: item.parts,
    };
  });
};

export const deleteChatMessage = (id: string): Promise<void> =>
  apiCall(`/chat/sparky-chat-history/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });

/** Leaving a chat does not stop its answer; this does. */
export const stopChatTurn = (
  profileId: string,
  turnId: string
): Promise<void> =>
  apiCall(`/chat/turns/${encodeURIComponent(turnId)}/stop`, {
    method: 'POST',
    headers: forProfile(profileId),
  });

const waiting = new Map<string, Promise<void>>();

/**
 * Waits until nothing more is written for the turn. Leaving it again adds no
 * second wait: the server lets only a few follow one answer.
 */
export const waitForChatTurn = (
  profileId: string,
  turnId: string
): Promise<void> => {
  const running = waiting.get(turnId);
  if (running) return running;
  const wait = waitUntilTurnEnds(turnId, {
    headers: forProfile(profileId),
  }).finally(() => waiting.delete(turnId));
  waiting.set(turnId, wait);
  return wait;
};

/** Whether the answer is still being written. */
export const isChatTurnRunning = (
  profileId: string,
  turnId: string
): Promise<boolean> =>
  isTurnRunning(turnId, { headers: forProfile(profileId) });
