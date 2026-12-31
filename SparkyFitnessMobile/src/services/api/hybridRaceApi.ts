import type {
  AddHybridRaceTemplateRequest,
  AddHybridRaceTemplateResponse,
  HybridRaceLastAttemptRequest,
  HybridRaceLastAttemptResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

export const addHybridRaceTemplate = (
  body: AddHybridRaceTemplateRequest
): Promise<AddHybridRaceTemplateResponse> =>
  apiFetch<AddHybridRaceTemplateResponse>({
    endpoint: '/api/v2/hybrid-race/templates',
    serviceName: 'Hybrid Race API',
    operation: 'add race template',
    method: 'POST',
    body,
  });

export const fetchHybridRaceLastAttempt = (
  body: HybridRaceLastAttemptRequest
): Promise<HybridRaceLastAttemptResponse> =>
  apiFetch<HybridRaceLastAttemptResponse>({
    endpoint: '/api/v2/hybrid-race/last-attempt',
    serviceName: 'Hybrid Race API',
    operation: 'fetch last race attempt',
    method: 'POST',
    body,
  });
