import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateJournalEntryRequest,
  JournalCategory,
  JournalEntryStatusFilter,
  UpdateJournalEntryRequest,
} from '@workspace/shared';
import {
  deleteJournalPhoto,
  updateJournalPrompts,
  uploadJournalPhoto,
} from '../services/api/journalApi';
import {
  createJournalNote,
  readJournalEntries,
  readJournalPrompts,
  readJournalStats,
  removeJournalNote,
  updateJournalNote,
} from '../offline/journalOffline';
import {
  journalListQueryKey,
  journalPromptsQueryKey,
  journalRootQueryKey,
  journalStatsQueryKey,
} from './queryKeys';

export interface JournalFilters {
  startDate: string;
  endDate: string;
  category?: JournalCategory;
  tag?: string;
  status?: JournalEntryStatusFilter;
  search?: string;
  limit?: number;
}

export function useJournalEntries(filters: JournalFilters, enabled = true) {
  const query = useQuery({
    queryKey: journalListQueryKey(filters),
    queryFn: () => readJournalEntries(filters),
    enabled: enabled && Boolean(filters.startDate && filters.endDate),
  });
  return {
    entries: query.data?.entries ?? [],
    nextCursor: query.data?.nextCursor ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

export function useJournalStats(today: string, enabled = true) {
  const query = useQuery({
    queryKey: journalStatsQueryKey(today),
    queryFn: () => readJournalStats(today),
    enabled: enabled && Boolean(today),
  });
  return {
    stats: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

const useInvalidateJournal = () => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: journalRootQueryKey });
};

export function useJournalPrompts(enabled = true) {
  const query = useQuery({
    queryKey: journalPromptsQueryKey(),
    queryFn: readJournalPrompts,
    enabled,
  });
  return {
    prompts: query.data?.prompts,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

export function useUpdateJournalPrompts() {
  const invalidate = useInvalidateJournal();
  return useMutation({
    mutationFn: (prompts: string[] | null) => updateJournalPrompts(prompts),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useCreateJournalEntry() {
  const invalidate = useInvalidateJournal();
  return useMutation({
    mutationFn: (input: CreateJournalEntryRequest) => createJournalNote(input),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useUpdateJournalEntry() {
  const invalidate = useInvalidateJournal();
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: UpdateJournalEntryRequest & CreateJournalEntryRequest;
    }) => updateJournalNote(id, patch),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useDeleteJournalEntry() {
  const invalidate = useInvalidateJournal();
  return useMutation({
    mutationFn: (id: string) => removeJournalNote(id),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useUploadJournalPhoto() {
  return useMutation({
    mutationFn: (input: {
      uri: string;
      width?: number | null;
      height?: number | null;
    }) => uploadJournalPhoto(input),
  });
}

export function useDeleteJournalPhoto() {
  const invalidate = useInvalidateJournal();
  return useMutation({
    mutationFn: (id: string) => deleteJournalPhoto(id),
    onSuccess: () => {
      void invalidate();
    },
  });
}
