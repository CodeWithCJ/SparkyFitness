import { apiCall } from '@/api/api';
import type { CreateWebhookInput, UpdateWebhookInput } from '@workspace/shared';

export interface WebhookItem {
  id: string;
  name: string;
  url: string;
  events: string[];
  enabled: boolean;
  has_secret: boolean;
  last_triggered_at: string | null;
  last_status: number | null;
  last_error: string | null;
}

export const listWebhooks = async (): Promise<WebhookItem[]> => {
  const res = await apiCall<{ webhooks: WebhookItem[] }>('/v2/webhooks');
  return res.webhooks ?? [];
};

export const createWebhook = (payload: CreateWebhookInput) =>
  apiCall<WebhookItem>('/v2/webhooks', { method: 'POST', body: payload });

export const updateWebhook = (id: string, payload: UpdateWebhookInput) =>
  apiCall<WebhookItem>(`/v2/webhooks/${id}`, {
    method: 'PATCH',
    body: payload,
  });

export const deleteWebhook = (id: string) =>
  apiCall(`/v2/webhooks/${id}`, { method: 'DELETE' });

export const testWebhook = (id: string) =>
  apiCall<{ ok: boolean; status: number | null; error: string | null }>(
    `/v2/webhooks/${id}/test`,
    { method: 'POST' }
  );
