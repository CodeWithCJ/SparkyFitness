import { apiCall } from '@/api/api';
import type {
  AddHybridRaceTemplateRequest,
  AddHybridRaceTemplateResponse,
  HybridRaceLastAttemptRequest,
  HybridRaceLastAttemptResponse,
} from '@workspace/shared';

export const addHybridRaceTemplate = (
  body: AddHybridRaceTemplateRequest
): Promise<AddHybridRaceTemplateResponse> =>
  apiCall('/v2/hybrid-race/templates', { method: 'POST', body });

export const fetchHybridRaceLastAttempt = (
  body: HybridRaceLastAttemptRequest
): Promise<HybridRaceLastAttemptResponse> =>
  apiCall('/v2/hybrid-race/last-attempt', {
    method: 'POST',
    body,
    // Fails on an older server or for someone acting on another's behalf:
    // the screen just shows no comparison.
    suppressErrorToast: true,
  });
