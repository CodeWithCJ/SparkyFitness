import { apiCall } from '@/api/api';
import {
  routineLogRequestSchema,
  routinesResponseSchema,
  type RoutineLogRequest,
  type RoutinesResponse,
} from '@workspace/shared';

/** Routines (yes/no custom categories with a schedule) for one calendar day. */
export const fetchRoutinesForDay = async (
  date: string
): Promise<RoutinesResponse> => {
  const response = await apiCall('/measurements/routines', {
    method: 'GET',
    params: { date },
  });
  return routinesResponseSchema.parse(response);
};

/** Tick or untick a routine for one calendar day. Idempotent. */
export const setRoutineDone = async (
  categoryId: string,
  payload: RoutineLogRequest
): Promise<void> => {
  await apiCall(`/measurements/routines/${categoryId}/log`, {
    method: 'PUT',
    body: routineLogRequestSchema.parse(payload),
  });
};
