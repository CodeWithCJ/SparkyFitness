import { apiCall } from '@/api/api';
import type {
  ApplyTrainingWeekBody,
  ApplyTrainingWeekResponse,
  SuggestTrainingWeekResponse,
} from '@workspace/shared';

/** Better lifting days for the next four weeks. Changes nothing. */
export const suggestTrainingWeek = (): Promise<SuggestTrainingWeekResponse> =>
  apiCall('/v2/training-planner/suggest', {
    method: 'POST',
    body: {},
    suppressErrorToast: true,
  });

/** Makes the suggested changes; a 409 when the training changed since. */
export const applyTrainingWeek = (
  body: ApplyTrainingWeekBody
): Promise<ApplyTrainingWeekResponse> =>
  apiCall('/v2/training-planner/apply', {
    method: 'POST',
    body,
    suppressErrorToast: true,
  });

/** Puts the days back that applying `body.moves` changed. */
export const undoTrainingWeek = (
  body: ApplyTrainingWeekBody
): Promise<ApplyTrainingWeekResponse> =>
  apiCall('/v2/training-planner/undo', {
    method: 'POST',
    body,
    suppressErrorToast: true,
  });
