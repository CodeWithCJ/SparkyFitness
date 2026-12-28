import { movementGuidesQueryKey } from '../../hooks/useMovementGuides';
import { queryClient } from '../../hooks/queryClient';
import { saveMovementGuide } from '../../services/api/movementGuidesApi';
import { MOVEMENT_GUIDE_SAVE, queuedGuideBody } from '../movementGuideOffline';
import { sendResultFromError } from '../syncEngine';
import { WELLNESS_PAYLOAD_VERSION } from '../wellnessQueue';
import type { OutboxHandler } from '../types';
import { registerOutboxHandler } from './registry';

const handler: OutboxHandler = {
  kind: MOVEMENT_GUIDE_SAVE,
  payloadVersion: WELLNESS_PAYLOAD_VERSION,
  upgrade: (payload) => payload,
  send: async (row, context) => {
    const body = queuedGuideBody(row.payload);
    if (!body) return { outcome: 'failed', error: 'Unreadable movement guide' };
    try {
      await saveMovementGuide(body, context?.serverConfig);
      return { outcome: 'synced' };
    } catch (error) {
      return sendResultFromError(error);
    }
  },
  onSynced: () => {
    void queryClient.invalidateQueries({ queryKey: movementGuidesQueryKey });
  },
};

/** Makes queued movement guides sendable. Called once at app start. */
export function registerMovementGuideHandlers(): void {
  registerOutboxHandler(handler);
}
