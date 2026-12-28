import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type {
  CompletenessCategory,
  CompletenessStatus,
  DailyCompletenessCategoryState,
} from '@workspace/shared';
import {
  clearDailyCompleteness,
  getDailyCompleteness,
  setDailyCompleteness,
} from '@/api/Diary/dailyCompletenessService';
import { dailyCompletenessKeys } from '@/api/keys/diary';
import { useActiveUser } from '@/contexts/ActiveUserContext';

export const useDailyCompleteness = (date: string) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: dailyCompletenessKeys.day(date),
    queryFn: async () => {
      const response = await getDailyCompleteness(date, date);
      const day = response.days.find((item) => item.date === date);
      return day?.categories ?? [];
    },
    enabled: !!date,
    meta: {
      errorMessage: t(
        'diary.completeness.loadError',
        'Failed to load daily completeness.'
      ),
    },
  });
};

export const useSetDailyCompletenessMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { activeUserId } = useActiveUser();
  return useMutation({
    mutationFn: (input: {
      entryDate: string;
      category: CompletenessCategory;
      status: CompletenessStatus;
    }) => setDailyCompleteness(input, activeUserId),
    onSuccess: (state, variables) => {
      queryClient.setQueryData<DailyCompletenessCategoryState[]>(
        dailyCompletenessKeys.day(variables.entryDate),
        (current) =>
          current?.map((item) =>
            item.category === state.category
              ? {
                  ...item,
                  explicitStatus: state.explicitStatus,
                  derivedHasEntries: state.derivedHasEntries,
                }
              : item
          )
      );
      queryClient.invalidateQueries({ queryKey: dailyCompletenessKeys.all });
    },
    meta: {
      errorMessage: t(
        'diary.completeness.saveError',
        'Failed to update daily completeness.'
      ),
    },
  });
};

export const useClearDailyCompletenessMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { activeUserId } = useActiveUser();
  return useMutation({
    mutationFn: (input: {
      entryDate: string;
      category: CompletenessCategory;
    }) => clearDailyCompleteness(input, activeUserId),
    onSuccess: (_result, variables) => {
      queryClient.setQueryData<DailyCompletenessCategoryState[]>(
        dailyCompletenessKeys.day(variables.entryDate),
        (current) =>
          current?.map((item) =>
            item.category === variables.category
              ? { ...item, explicitStatus: null }
              : item
          )
      );
      queryClient.invalidateQueries({ queryKey: dailyCompletenessKeys.all });
    },
    meta: {
      errorMessage: t(
        'diary.completeness.clearError',
        'Failed to clear daily completeness.'
      ),
    },
  });
};
