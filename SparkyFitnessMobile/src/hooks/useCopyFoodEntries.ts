import { ApiError } from '../services/api/errors';
import {
  copyFoodEntries,
  type CopyFoodEntriesPayload,
} from '../services/api/foodEntriesApi';
import { LegacyCopyFailure, useMealCopy } from './useMealCopy';

interface UseCopyFoodEntriesOptions {
  onSuccess?: (payload: CopyFoodEntriesPayload) => void;
  onManySuccess?: (copiedDates: string[]) => void;
}

export function useCopyFoodEntries(options?: UseCopyFoodEntriesOptions) {
  const { copy, isPending } = useMealCopy();
  const copyMealToDays = (payloads: CopyFoodEntriesPayload[]) => {
    const first = payloads[0];
    if (!first) return;
    const targetDates = payloads.map((p) => p.targetDate);
    copy(
      {
        kind: 'meal',
        sourceDate: first.sourceDate,
        sourceMealTypeId: first.sourceMealType,
        targetMealTypeId: first.targetMealType,
        targetDates,
        useCurrentTime: targetDates.length === 1 && !!first.useCurrentTime,
      },
      async (config) => {
        // Older servers copy one day at a time. Keep trying the remaining
        // dates if one fails, without ever replaying a partial result here.
        const copied: string[] = [];
        const failed: string[] = [];
        const unconfirmed: string[] = [];
        for (const payload of payloads) {
          try {
            await copyFoodEntries(payload, config);
            copied.push(payload.targetDate);
          } catch (error) {
            // Only an explicit validation or access rejection rules out a commit.
            if (
              error instanceof ApiError &&
              [400, 401, 403, 422].includes(error.statusCode)
            )
              failed.push(payload.targetDate);
            else unconfirmed.push(payload.targetDate);
          }
        }
        if (failed.length || unconfirmed.length)
          throw new LegacyCopyFailure(failed, unconfirmed, copied);
      },
      {
        onSuccess: (request) => {
          const dates =
            request.kind === 'meal'
              ? request.targetDates
              : [request.targetDate];
          if (payloads.length > 1 || dates.length > 1)
            options?.onManySuccess?.(dates);
          else options?.onSuccess?.(first);
        },
      }
    );
  };
  return {
    copyMeal: (payload: CopyFoodEntriesPayload) => copyMealToDays([payload]),
    copyMealToDays,
    isPending,
  };
}
