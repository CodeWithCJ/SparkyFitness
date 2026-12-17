import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type {
  CreateJournalEntryRequest,
  JournalCategory,
  UpdateJournalEntryRequest,
} from '@workspace/shared';
import {
  createJournalEntry,
  deleteJournalEntry,
  getJournalEntries,
  updateJournalEntry,
} from '@/api/Journal/journalService';
import { journalKeys } from '@/api/keys/diary';

export interface JournalFilters {
  startDate: string;
  endDate: string;
  category?: JournalCategory;
  search?: string;
  limit?: number;
}

export const useJournalEntries = (filters: JournalFilters) => {
  const { t } = useTranslation();
  return useInfiniteQuery({
    queryKey: journalKeys.list(filters),
    queryFn: ({ pageParam }) =>
      getJournalEntries({ ...filters, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    meta: {
      errorMessage: t(
        'diary.journal.loadError',
        'Failed to load journal notes.'
      ),
    },
  });
};

export const useCreateJournalEntryMutation = (ownerUserId?: string | null) => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (input: CreateJournalEntryRequest) =>
      createJournalEntry(input, ownerUserId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: journalKeys.all });
    },
    meta: {
      errorMessage: t(
        'diary.journal.saveError',
        'Failed to save the journal note.'
      ),
    },
  });
};

export const useUpdateJournalEntryMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: UpdateJournalEntryRequest;
    }) => updateJournalEntry(id, patch),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: journalKeys.all });
    },
    meta: {
      errorMessage: t(
        'diary.journal.updateError',
        'Failed to update the journal note.'
      ),
    },
  });
};

export const useDeleteJournalEntryMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (id: string) => deleteJournalEntry(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: journalKeys.all });
    },
    meta: {
      errorMessage: t(
        'diary.journal.deleteError',
        'Failed to delete the journal note.'
      ),
    },
  });
};
