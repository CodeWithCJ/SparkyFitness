import { yesterdaySelection } from '@workspace/shared';
import {
  copyFoodEntriesFromYesterday,
  copyAllFoodEntriesFromYesterday,
} from '../services/api/foodEntriesApi';
import { useMealCopy } from './useMealCopy';

export type CopyFromYesterdayPayload =
  | {
      kind: 'selected';
      mealIds: string[];
      targetDate: string;
      useCurrentTime?: boolean;
    }
  | { kind: 'all'; targetDate: string };

export function useCopyFromYesterday(changePreference?: () => void) {
  const { copy, isPending } = useMealCopy(changePreference);
  const copyFromYesterday = (
    payload: CopyFromYesterdayPayload,
    options?: { onSuccess?: () => void; onSettled?: () => void }
  ) => {
    const { targetDate } = payload;
    const selection =
      payload.kind === 'all'
        ? yesterdaySelection(targetDate)
        : yesterdaySelection(
            targetDate,
            payload.mealIds,
            payload.useCurrentTime
          );
    copy(
      selection,
      async (config) => {
        if (payload.kind === 'all')
          return copyAllFoodEntriesFromYesterday({ targetDate }, config);
        for (const mealType of payload.mealIds) {
          await copyFoodEntriesFromYesterday(
            {
              targetDate,
              mealType,
              ...(payload.mealIds.length === 1 &&
                payload.useCurrentTime && { useCurrentTime: true }),
            },
            config
          );
        }
      },
      options
    );
  };
  return { copyFromYesterday, isPending };
}
