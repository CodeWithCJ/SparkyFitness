import type {
  ApplyTrainingWeekBody,
  ApplyTrainingWeekResponse,
  SuggestTrainingWeekResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

const SERVICE_NAME = 'Training Planner API';

/** Better lifting days for the next four weeks. Changes nothing. */
export const suggestTrainingWeek = (): Promise<SuggestTrainingWeekResponse> =>
  apiFetch<SuggestTrainingWeekResponse>({
    endpoint: '/api/v2/training-planner/suggest',
    serviceName: SERVICE_NAME,
    operation: 'suggest training week',
    method: 'POST',
    body: {},
  });

/** Makes the suggested changes; a 409 when the training changed since. */
export const applyTrainingWeek = (
  body: ApplyTrainingWeekBody
): Promise<ApplyTrainingWeekResponse> =>
  apiFetch<ApplyTrainingWeekResponse>({
    endpoint: '/api/v2/training-planner/apply',
    serviceName: SERVICE_NAME,
    operation: 'apply training week',
    method: 'POST',
    body,
  });

/** Puts the days back that applying `body.moves` changed. */
export const undoTrainingWeek = (
  body: ApplyTrainingWeekBody
): Promise<ApplyTrainingWeekResponse> =>
  apiFetch<ApplyTrainingWeekResponse>({
    endpoint: '/api/v2/training-planner/undo',
    serviceName: SERVICE_NAME,
    operation: 'undo training week',
    method: 'POST',
    body,
  });
