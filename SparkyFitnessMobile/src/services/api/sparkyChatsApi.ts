import {
  ORIGINAL_SPARKY_CHAT,
  type CreateSparkyChatResponse,
  type RenameSparkyChatBody,
  type SparkyChatsResponse,
  type SparkyChatSummary,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { ApiError } from './errors';

const BASE = '/api/v2/chats';
const SERVICE = 'Chat API';

const chatPath = (chatId: string | null) =>
  `${BASE}/${encodeURIComponent(chatId ?? ORIGINAL_SPARKY_CHAT)}`;

/** Last used first; null from a server that has only the one chat. */
export const fetchSparkyChats = async (): Promise<
  SparkyChatSummary[] | null
> => {
  try {
    const { chats } = await apiFetch<SparkyChatsResponse>({
      endpoint: BASE,
      serviceName: SERVICE,
      operation: 'list chats',
      expectedStatus: 404,
    });
    return chats;
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404) return null;
    throw error;
  }
};

export const createSparkyChat = (): Promise<CreateSparkyChatResponse> =>
  apiFetch<CreateSparkyChatResponse>({
    endpoint: BASE,
    serviceName: SERVICE,
    operation: 'create a chat',
    method: 'POST',
  });

/** A null `chatId` is the original chat, here and below. */
export const renameSparkyChat = (
  chatId: string | null,
  title: string
): Promise<void> =>
  apiFetch<void>({
    endpoint: chatPath(chatId),
    serviceName: SERVICE,
    operation: 'rename a chat',
    method: 'PATCH',
    body: { title } satisfies RenameSparkyChatBody,
  });

export const deleteSparkyChat = (chatId: string | null): Promise<void> =>
  apiFetch<void>({
    endpoint: chatPath(chatId),
    serviceName: SERVICE,
    operation: 'delete a chat',
    method: 'DELETE',
  });
