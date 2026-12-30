import { apiFetch } from './apiClient';
import type {
  BreathingPatternResponse,
  BreathingPatternsResponse,
  CreateMindfulnessSessionBody,
  MindfulnessSessionResponse,
  MindfulnessDaySummaryResponse,
  SaveBreathingPatternBody,
} from '@workspace/shared';

export const fetchMindfulnessDaySummary = (
  date: string,
  userId?: string
): Promise<MindfulnessDaySummaryResponse> => {
  const params = new URLSearchParams({ date });
  if (userId) params.set('userId', userId);

  return apiFetch<MindfulnessDaySummaryResponse>({
    endpoint: `/api/v2/mindfulness/day-summary?${params.toString()}`,
    serviceName: 'Mindfulness API',
    operation: 'fetch day summary',
  });
};

export const updateMindfulnessSession = (
  id: string,
  data: Partial<CreateMindfulnessSessionBody>
): Promise<MindfulnessSessionResponse> => {
  return apiFetch<MindfulnessSessionResponse>({
    endpoint: `/api/v2/mindfulness/entries/${id}`,
    method: 'PUT',
    body: data,
    serviceName: 'Mindfulness API',
    operation: 'update mindfulness session',
  });
};

export const createMindfulnessSession = (
  data: CreateMindfulnessSessionBody
): Promise<MindfulnessSessionResponse> => {
  return apiFetch<MindfulnessSessionResponse>({
    endpoint: '/api/v2/mindfulness/entries',
    method: 'POST',
    body: data,
    serviceName: 'Mindfulness API',
    operation: 'create mindfulness session',
  });
};

export const deleteMindfulnessSession = (
  id: string
): Promise<{ success: boolean }> => {
  return apiFetch<{ success: boolean }>({
    endpoint: `/api/v2/mindfulness/entries/${id}`,
    method: 'DELETE',
    serviceName: 'Mindfulness API',
    operation: 'delete mindfulness session',
  });
};

export const fetchBreathingPatterns =
  (): Promise<BreathingPatternsResponse> => {
    return apiFetch<BreathingPatternsResponse>({
      endpoint: '/api/v2/mindfulness/breathing-patterns',
      serviceName: 'Mindfulness API',
      operation: 'fetch breathing patterns',
    });
  };

export const saveBreathingPattern = (
  data: SaveBreathingPatternBody
): Promise<BreathingPatternResponse> => {
  return apiFetch<BreathingPatternResponse>({
    endpoint: '/api/v2/mindfulness/breathing-patterns',
    method: 'POST',
    body: data,
    serviceName: 'Mindfulness API',
    operation: 'save breathing pattern',
  });
};

export const deleteBreathingPattern = (id: string): Promise<void> => {
  return apiFetch<void>({
    endpoint: `/api/v2/mindfulness/breathing-patterns/${id}`,
    method: 'DELETE',
    serviceName: 'Mindfulness API',
    operation: 'delete breathing pattern',
  });
};
