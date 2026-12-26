import type { CopyFoodEntriesPayload } from '../services/api/foodEntriesApi';
import { useMealCopy } from './useMealCopy';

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
