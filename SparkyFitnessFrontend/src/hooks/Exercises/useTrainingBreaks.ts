import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  TRAINING_BREAK_ERROR_CODES,
  type CreateTrainingBreakBody,
  type TrainingBreakReturnChoice,
  type TrainingBreaksResponse,
  type UpdateTrainingBreakBody,
} from '@workspace/shared';
import { HttpApiError } from '@/api/api';
import {
  checkInTrainingBreak,
  deleteTrainingBreak,
  getTrainingBreaks,
  returnFromTrainingBreak,
  startTrainingBreak,
  updateTrainingBreak,
} from '@/api/Exercises/trainingBreaks';
import { runProgramKeys } from '@/api/keys/runPrograms';
import { useTrainingBreakInvalidation } from '@/hooks/useInvalidateKeys';

/** The person's time off. Owner-only, so off while acting for someone else. */
export const useTrainingBreaks = (enabled = true) =>
  useQuery<TrainingBreaksResponse>({
    queryKey: runProgramKeys.timeOff(),
    queryFn: getTrainingBreaks,
    enabled,
    // The phone and the passing of days change it too.
    staleTime: 0,
  });

export type TrainingBreakChange =
  | { type: 'start'; body: CreateTrainingBreakBody }
  | { type: 'update'; id: string; body: UpdateTrainingBreakBody }
  | { type: 'delete'; id: string }
  | { type: 'checkIn'; id: string; stillOff: boolean }
  | { type: 'return'; id: string; choice: TrainingBreakReturnChoice };

const send = (change: TrainingBreakChange): Promise<TrainingBreaksResponse> => {
  switch (change.type) {
    case 'start':
      return startTrainingBreak(change.body);
    case 'update':
      return updateTrainingBreak(change.id, change.body);
    case 'delete':
      return deleteTrainingBreak(change.id);
    case 'checkIn':
      return checkInTrainingBreak(change.id, change.stillOff);
    case 'return':
      return returnFromTrainingBreak(change.id, change.choice);
  }
};

export const useTrainingBreakMutation = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const invalidate = useTrainingBreakInvalidation();
  return useMutation({
    mutationFn: send,
    scope: { id: 'training-breaks' },
    onSuccess: (response) => {
      // A read that began before this write must not land after it.
      void queryClient.cancelQueries({ queryKey: runProgramKeys.timeOff() });
      queryClient.setQueryData(runProgramKeys.timeOff(), response);
      invalidate();
    },
    meta: {
      errorMessage: (error: unknown) =>
        error instanceof HttpApiError &&
        error.code === TRAINING_BREAK_ERROR_CODES.overlap
          ? t(
              'timeOff.errors.overlap',
              'You already have time off on some of these days.'
            )
          : t(
              'timeOff.errors.save',
              'Could not save your time off. Please try again.'
            ),
    },
  });
};
