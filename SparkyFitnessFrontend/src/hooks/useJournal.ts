import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  JOURNAL_LIST_MAX_LIMIT,
  type CreateJournalEntryRequest,
  type JournalEntryStatusFilter,
  type JournalCategory,
  type UpdateJournalEntryRequest,
} from '@workspace/shared';
import {
  createJournalEntry,
  deleteJournalEntry,
  deleteJournalPhoto,
  getJournalEntries,
  getJournalPrompts,
  getJournalStats,
  updateJournalEntry,
  updateJournalPrompts,
  uploadJournalPhoto,
} from '@/api/Journal/journalService';
import { journalKeys } from '@/api/keys/diary';
import { useActiveUser } from '@/contexts/ActiveUserContext';

export interface JournalFilters {
  startDate: string;
  endDate: string;
  category?: JournalCategory;
  tag?: string;
  status?: JournalEntryStatusFilter;
  search?: string;
  limit?: number;
}

const JOURNAL_PAGE_SIZE = 50;

export const useJournalEntries = (filters: JournalFilters, enabled = true) => {
  const { t } = useTranslation();
  return useInfiniteQuery({
    queryKey: journalKeys.list(filters),
    queryFn: ({ pageParam }) =>
      getJournalEntries({
        ...filters,
        limit: filters.limit ?? JOURNAL_PAGE_SIZE,
        cursor: pageParam,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: enabled && !!filters.startDate && !!filters.endDate,
    meta: {
      errorMessage: t('journal.loadError', 'Failed to load journal entries.'),
    },
  });
};

export const useJournalCalendarEntries = (
  filters: JournalFilters,
  enabled = true
) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: journalKeys.list({ ...filters, limit: JOURNAL_LIST_MAX_LIMIT }),
    queryFn: () =>
      getJournalEntries({ ...filters, limit: JOURNAL_LIST_MAX_LIMIT }),
    enabled: enabled && !!filters.startDate && !!filters.endDate,
    meta: {
      errorMessage: t('journal.loadError', 'Failed to load journal entries.'),
    },
  });
};

export const useJournalStats = (today: string) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: journalKeys.stats(today),
    queryFn: () => getJournalStats(today),
    enabled: !!today,
    meta: {
      errorMessage: t(
        'journal.statsLoadError',
        'Failed to load journal insights.'
      ),
    },
  });
};

export const useJournalPrompts = () => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: journalKeys.prompts(),
    queryFn: () => getJournalPrompts(),
    meta: {
      errorMessage: t(
        'journal.prompts.loadError',
        'Failed to load reflection prompts.'
      ),
    },
  });
};

export const useUpdateJournalPromptsMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (prompts: string[] | null) => updateJournalPrompts(prompts),
    onSuccess: (data) => {
      queryClient.setQueryData(journalKeys.prompts(), data);
    },
    meta: {
      errorMessage: t(
        'journal.prompts.saveError',
        'Failed to save your prompts.'
      ),
    },
  });
};

export const useCreateJournalEntryMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { activeUserId } = useActiveUser();
  return useMutation({
    mutationFn: (input: CreateJournalEntryRequest) =>
      createJournalEntry(input, activeUserId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: journalKeys.all });
    },
    meta: {
      errorMessage: t('journal.saveError', 'Failed to save the journal entry.'),
    },
  });
};

export const useUpdateJournalEntryMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { activeUserId } = useActiveUser();
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: UpdateJournalEntryRequest;
    }) => updateJournalEntry(id, patch, activeUserId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: journalKeys.all });
    },
    meta: {
      errorMessage: t(
        'journal.updateError',
        'Failed to update the journal entry.'
      ),
    },
  });
};

export const useDeleteJournalEntryMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { activeUserId } = useActiveUser();
  return useMutation({
    mutationFn: (id: string) => deleteJournalEntry(id, activeUserId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: journalKeys.all });
    },
    meta: {
      errorMessage: t(
        'journal.deleteError',
        'Failed to delete the journal entry.'
      ),
    },
  });
};

export const useUploadJournalPhotoMutation = () => {
  const { t } = useTranslation();
  const { activeUserId } = useActiveUser();
  return useMutation({
    mutationFn: ({
      file,
      width,
      height,
    }: {
      file: File;
      width?: number | null;
      height?: number | null;
    }) => uploadJournalPhoto(file, { width, height }, activeUserId),
    meta: {
      errorMessage: t(
        'journal.photoUploadError',
        'Failed to upload the picture.'
      ),
    },
  });
};

export const useDeleteJournalPhotoMutation = () => {
  const queryClient = useQueryClient();
  const { activeUserId } = useActiveUser();
  return useMutation({
    mutationFn: (id: string) => deleteJournalPhoto(id, activeUserId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: journalKeys.all });
    },
  });
};
