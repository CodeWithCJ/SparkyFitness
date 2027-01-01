import {
  ORIGINAL_SPARKY_CHAT,
  type CreateSparkyChatResponse,
  type SparkyChatsResponse,
} from '@workspace/shared';
import { apiCall } from '@/api/api';
import { forProfile } from '@/utils/forProfile';

const chatPath = (chatId: string | null) =>
  `/v2/chats/${chatId ?? ORIGINAL_SPARKY_CHAT}`;

export const listSparkyChats = (
  profileId: string
): Promise<SparkyChatsResponse> =>
  apiCall('/v2/chats', { method: 'GET', headers: forProfile(profileId) });

export const createSparkyChat = (
  profileId: string
): Promise<CreateSparkyChatResponse> =>
  apiCall('/v2/chats', {
    method: 'POST',
    headers: forProfile(profileId),
    // The message that needed it shows the failure.
    suppressErrorToast: true,
  });

export const renameSparkyChat = (
  profileId: string,
  chatId: string | null,
  title: string
): Promise<void> =>
  apiCall(chatPath(chatId), {
    method: 'PATCH',
    body: { title },
    headers: forProfile(profileId),
  });

export const deleteSparkyChat = (
  profileId: string,
  chatId: string | null
): Promise<void> =>
  apiCall(chatPath(chatId), {
    method: 'DELETE',
    headers: forProfile(profileId),
  });
