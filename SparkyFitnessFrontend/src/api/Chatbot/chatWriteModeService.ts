import { apiCall } from '@/api/api';
import {
  chatWriteModeResponseSchema,
  type ChatWriteMode,
} from '@workspace/shared';

export const getChatWriteMode = async () =>
  chatWriteModeResponseSchema.parse(await apiCall('/chat/write-mode'));

export const saveChatWriteMode = async (mode: ChatWriteMode) =>
  chatWriteModeResponseSchema.parse(
    await apiCall('/chat/write-mode', { method: 'PUT', body: { mode } })
  );
