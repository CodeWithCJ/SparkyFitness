import {
  chatWriteModeResponseSchema,
  type ChatWriteMode,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

export async function fetchChatWriteMode() {
  return chatWriteModeResponseSchema.parse(
    await apiFetch<unknown>({
      endpoint: '/api/chat/write-mode',
      serviceName: 'AI Settings',
      operation: 'fetch how Sparky may change data',
    })
  );
}

export async function saveChatWriteMode(mode: ChatWriteMode) {
  return chatWriteModeResponseSchema.parse(
    await apiFetch<unknown>({
      endpoint: '/api/chat/write-mode',
      method: 'PUT',
      body: { mode },
      serviceName: 'AI Settings',
      operation: 'save how Sparky may change data',
    })
  );
}
