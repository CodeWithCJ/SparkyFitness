import {
  WORKOUT_EVENT_MAX_AGE_MS,
  type LiveWorkoutEvent,
} from '@workspace/shared';
import { useAppPreferencesStore } from '../../stores/appPreferencesStore';
import { getActiveServerConfig } from '../storage';
import { apiFetch } from './apiClient';

// Best effort only. Never enqueue, retry or infer transitions from restored state.
export function sendWorkoutEvent(
  state: {
    sessionId: string | null;
    pendingCreate: unknown;
    sourceServerConfigId: string | null;
  },
  event: LiveWorkoutEvent['event'],
  occurredAt: number,
  setId?: string | null
) {
  const { sessionId, sourceServerConfigId } = state;
  if (
    !sessionId ||
    state.pendingCreate ||
    !useAppPreferencesStore.getState().liveWorkoutEvents ||
    Math.abs(Date.now() - occurredAt) > WORKOUT_EVENT_MAX_AGE_MS
  )
    return;
  const body: LiveWorkoutEvent = {
    event,
    sessionId,
    occurredAt,
    setId: setId ?? undefined,
  };
  void getActiveServerConfig()
    .then((serverConfig) => {
      if (
        !serverConfig ||
        (sourceServerConfigId && sourceServerConfigId !== serverConfig.id)
      )
        return;
      return apiFetch<void>({
        serverConfig,
        endpoint: '/api/v2/webhooks/workout-events',
        method: 'POST',
        body,
        serviceName: 'Workout webhooks',
        operation: 'send live event',
        timeoutMs: 4000,
        logResponseBody: false,
      });
    })
    .catch(() => {
      // apiFetch logs failures. The workout must continue even when the server is down.
    });
}
