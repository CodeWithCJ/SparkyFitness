import { yesterdaySelection } from '@workspace/shared';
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
    copy(selection, options);
  };
  return { copyFromYesterday, isPending };
}
