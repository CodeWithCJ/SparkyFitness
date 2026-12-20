import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createWebhook,
  deleteWebhook,
  listWebhooks,
  testWebhook,
  updateWebhook,
} from '@/api/Settings/webhooks';
import type { CreateWebhookInput, UpdateWebhookInput } from '@workspace/shared';

export function useWebhooks() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['webhooks'],
    queryFn: listWebhooks,
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ['webhooks'] });

  return {
    webhooks: query.data ?? [],
    isLoading: query.isLoading,
    create: async (payload: CreateWebhookInput) => {
      const created = await createWebhook(payload);
      await invalidate();
      return created;
    },
    update: async (id: string, payload: UpdateWebhookInput) => {
      const updated = await updateWebhook(id, payload);
      await invalidate();
      return updated;
    },
    remove: async (id: string) => {
      await deleteWebhook(id);
      await invalidate();
    },
    test: async (id: string) => {
      const result = await testWebhook(id);
      await invalidate();
      return result;
    },
  };
}
