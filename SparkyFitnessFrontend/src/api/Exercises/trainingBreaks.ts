import { apiCall } from '@/api/api';
import type {
  CreateTrainingBreakBody,
  TrainingBreakReturnChoice,
  TrainingBreaksResponse,
  UpdateTrainingBreakBody,
} from '@workspace/shared';

/** `/v2/training-breaks`: time off from training. Owner-only. */

export const getTrainingBreaks = (): Promise<TrainingBreaksResponse> =>
  apiCall('/v2/training-breaks', { method: 'GET' });

export const startTrainingBreak = (
  body: CreateTrainingBreakBody
): Promise<TrainingBreaksResponse> =>
  apiCall('/v2/training-breaks', { method: 'POST', body });

export const updateTrainingBreak = (
  id: string,
  body: UpdateTrainingBreakBody
): Promise<TrainingBreaksResponse> =>
  apiCall(`/v2/training-breaks/${id}`, { method: 'PUT', body });

export const deleteTrainingBreak = (
  id: string
): Promise<TrainingBreaksResponse> =>
  apiCall(`/v2/training-breaks/${id}`, { method: 'DELETE' });

/** Still off, or (`false`) back and, after being sick, feeling better. */
export const checkInTrainingBreak = (
  id: string,
  stillOff: boolean
): Promise<TrainingBreaksResponse> =>
  apiCall(`/v2/training-breaks/${id}/check-in`, {
    method: 'POST',
    body: { still_off: stillOff },
  });

export const returnFromTrainingBreak = (
  id: string,
  choice: TrainingBreakReturnChoice
): Promise<TrainingBreaksResponse> =>
  apiCall(`/v2/training-breaks/${id}/return`, {
    method: 'POST',
    body: { choice },
  });
