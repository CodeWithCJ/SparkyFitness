import { useQuery } from '@tanstack/react-query';
import type { SessionAdjustmentRequest } from '@workspace/shared';
import { getSessionAdjustment } from '@/api/Exercises/workoutCoaching';
import { sessionAdjustmentKeys } from '@/api/keys/exercises';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useRecoveryCorrections } from './useRecoveryCorrections';

/** The planned workout: its plan assignment, or the preset started alone. */
export type SessionAdjustmentTarget = Pick<
  SessionAdjustmentRequest,
  'workout_preset_id' | 'workout_plan_assignment_id'
>;

/**
 * Suggested changes to a planned workout. Nothing waits for it and a failure
 * shows nothing: the workout starts as planned.
 */
export function useSessionAdjustment(
  target: SessionAdjustmentTarget,
  minutes: number | null
) {
  const { activeUserId } = useActiveUser();
  const { corrections } = useRecoveryCorrections();
  const request: SessionAdjustmentRequest = {
    ...target,
    ...(minutes === null ? {} : { minutes }),
    ...(Object.keys(corrections).length > 0 ? { corrections } : {}),
  };
  return useQuery({
    queryKey: sessionAdjustmentKeys.forRequest(activeUserId, request),
    queryFn: () => getSessionAdjustment(request),
    enabled: !!activeUserId,
    // The labels ease as the hours pass, and a finished workout changes them.
    staleTime: 0,
    retry: false,
  });
}
