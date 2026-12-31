import { useQuery } from '@tanstack/react-query';
import type { SessionAdjustmentRequest } from '@workspace/shared';
import { fetchSessionAdjustment } from '../services/api/workoutCoachingApi';
import { sessionAdjustmentQueryKey } from './queryKeys';
import { useRecoveryCorrections } from './useRecoveryCorrections';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/** The planned workout: its plan assignment, or the preset started alone. */
export type SessionAdjustmentTarget = Pick<
  SessionAdjustmentRequest,
  'workout_preset_id' | 'workout_plan_assignment_id'
>;

/**
 * Suggested changes to a planned workout. There is no data offline or on a
 * server without the route, and nothing waits for it: the workout starts as
 * planned.
 */
export function useSessionAdjustment(
  target: SessionAdjustmentTarget,
  minutes: number | null
) {
  const { corrections } = useRecoveryCorrections();
  const request: SessionAdjustmentRequest = {
    ...target,
    ...(minutes === null ? {} : { minutes }),
    ...(Object.keys(corrections).length > 0 ? { corrections } : {}),
  };
  const query = useQuery({
    queryKey: sessionAdjustmentQueryKey(request),
    queryFn: () => fetchSessionAdjustment(request),
    retry: false,
  });
  useRefetchOnFocus(query.refetch);
  return { data: query.data, isFetching: query.isFetching };
}
