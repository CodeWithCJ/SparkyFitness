import { apiCall } from '@/api/api';
import type {
  AddRunnerRoutineRequest,
  AddRunnerRoutineResponse,
  RunnerRoutineId,
  RunnerRoutinesResponse,
} from '@workspace/shared';

export const fetchRunnerRoutines = (): Promise<RunnerRoutinesResponse> =>
  apiCall('/v2/runner-routines', { method: 'GET' });

export const addRunnerRoutine = (
  routineId: RunnerRoutineId,
  body: AddRunnerRoutineRequest
): Promise<AddRunnerRoutineResponse> =>
  apiCall(`/v2/runner-routines/${routineId}`, { method: 'POST', body });
