import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useCreateMedicationEntryMutation,
  useDeleteMedicationEntryMutation,
  useUpdateMedicationEntryMutation,
} from '@/hooks/useMedications';
import { useDailyCompleteness } from '@/hooks/useDailyCompleteness';
import {
  createMedicationEntry,
  deleteMedicationEntry,
  updateMedicationEntry,
} from '@/api/Medications/medicationService';
import { getDailyCompleteness } from '@/api/Diary/dailyCompletenessService';
import {
  COMPLETENESS_CATEGORIES,
  type DailyCompletenessCategoryState,
  type DailyCompletenessResponse,
} from '@workspace/shared';
import type { MedicationEntry } from '@/types/medications';

jest.mock('@/api/Medications/medicationService', () => ({
  createMedicationEntry: jest.fn(),
  updateMedicationEntry: jest.fn(),
  deleteMedicationEntry: jest.fn(),
}));
jest.mock('@/api/Diary/dailyCompletenessService', () => ({
  getDailyCompleteness: jest.fn(),
  setDailyCompleteness: jest.fn(),
  clearDailyCompleteness: jest.fn(),
}));

const date = '2026-12-17';
const otherDate = '2026-12-18';

const medicationEntry: MedicationEntry = {
  id: 'entry-1',
  medication_id: 'med-1',
  schedule_id: null,
  user_id: 'user-1',
  status: 'taken',
  taken_at: `${date}T09:00:00.000Z`,
  scheduled_for: null,
  entry_date: date,
  med_name_snapshot: 'Vitamin D',
  dose_amount_snapshot: 1,
  dose_unit_snapshot: 'dose',
  notes: null,
  source: 'manual',
  custom_fields: {},
  created_at: `${date}T09:00:00.000Z`,
  updated_at: `${date}T09:00:00.000Z`,
};

function responseWithEntries(
  hasMedicationEntries: boolean
): DailyCompletenessResponse {
  const categories: DailyCompletenessCategoryState[] =
    COMPLETENESS_CATEGORIES.map((category) => ({
      category,
      explicitStatus: null,
      derivedHasEntries:
        hasMedicationEntries &&
        (category === 'medication' || category === 'supplements'),
    }));
  return {
    startDate: date,
    endDate: date,
    days: [{ date, categories }],
  };
}

function setupCompleteness(initialHasEntries: boolean) {
  let serverHasEntries = initialHasEntries;
  jest
    .mocked(getDailyCompleteness)
    .mockImplementation(async () => responseWithEntries(serverHasEntries));
  // Match the app's 5-minute staleTime: without invalidation a mounted query
  // does not refetch, which is what left the Day completeness bar stale.
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 5 * 60 * 1000 },
      mutations: { retry: false },
    },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(
    () => ({
      completeness: useDailyCompleteness(date),
      createEntry: useCreateMedicationEntryMutation(),
      updateEntry: useUpdateMedicationEntryMutation(),
      deleteEntry: useDeleteMedicationEntryMutation(),
    }),
    { wrapper }
  );
  return {
    result,
    client,
    unmount,
    setServerHasEntries: (value: boolean) => {
      serverHasEntries = value;
    },
    derived: (category: 'medication' | 'supplements') =>
      result.current.completeness.data?.find(
        (item) => item.category === category
      )?.derivedHasEntries,
  };
}

describe('medication and supplement entry changes refresh Day completeness', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(createMedicationEntry).mockResolvedValue(medicationEntry);
    jest.mocked(updateMedicationEntry).mockResolvedValue(medicationEntry);
    jest.mocked(deleteMedicationEntry).mockResolvedValue(undefined);
  });

  it('shows Medication and Supplements after logging an entry without a reload', async () => {
    const session = setupCompleteness(false);
    try {
      await waitFor(() =>
        expect(session.result.current.completeness.isSuccess).toBe(true)
      );
      expect(session.derived('medication')).toBe(false);
      expect(session.derived('supplements')).toBe(false);

      session.setServerHasEntries(true);
      await act(async () => {
        await session.result.current.createEntry.mutateAsync({
          medication_id: 'med-1',
          entry_date: date,
        });
      });

      await waitFor(() => expect(session.derived('medication')).toBe(true));
      expect(session.derived('supplements')).toBe(true);
      expect(getDailyCompleteness).toHaveBeenCalledTimes(2);
    } finally {
      session.unmount();
      session.client.clear();
    }
  });

  it('clears Medication and Supplements after editing an entry to another day', async () => {
    const session = setupCompleteness(true);
    try {
      await waitFor(() => expect(session.derived('medication')).toBe(true));
      expect(session.derived('supplements')).toBe(true);

      session.setServerHasEntries(false);
      await act(async () => {
        await session.result.current.updateEntry.mutateAsync({
          id: 'entry-1',
          body: { entry_date: otherDate },
        });
      });

      await waitFor(() => expect(session.derived('medication')).toBe(false));
      expect(session.derived('supplements')).toBe(false);
      expect(getDailyCompleteness).toHaveBeenCalledTimes(2);
    } finally {
      session.unmount();
      session.client.clear();
    }
  });

  it('clears Medication and Supplements after deleting an entry', async () => {
    const session = setupCompleteness(true);
    try {
      await waitFor(() => expect(session.derived('medication')).toBe(true));
      expect(session.derived('supplements')).toBe(true);

      session.setServerHasEntries(false);
      await act(async () => {
        await session.result.current.deleteEntry.mutateAsync('entry-1');
      });

      await waitFor(() => expect(session.derived('medication')).toBe(false));
      expect(session.derived('supplements')).toBe(false);
      expect(getDailyCompleteness).toHaveBeenCalledTimes(2);
    } finally {
      session.unmount();
      session.client.clear();
    }
  });
});
