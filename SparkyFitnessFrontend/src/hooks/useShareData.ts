/** The data behind the share cards, read only while a share dialog is open. */
import { useQuery } from '@tanstack/react-query';
import { loggingStreakResponseSchema } from '@workspace/shared';
import { apiCall } from '@/api/api';
import { fetchCheckInPhotoBlob } from '@/api/CheckIn/checkInPhotoService';
import {
  fetchFirstMeasurementDay,
  fetchRecentStandardMeasurements,
} from '@/api/CheckIn/checkInService';
import { loadDailySummary } from '@/api/Diary/dailySummaryService';
import {
  listMedicationEntries,
  listMedications,
} from '@/api/Medications/medicationService';
import { getDailyScores, loadReportsData } from '@/api/Reports/reportsService';

export const useShareDay = (date: string, userId?: string) => ({
  summary: useQuery({
    queryKey: ['share', 'day', date],
    queryFn: () => loadDailySummary(date),
  }),
  report: useQuery({
    queryKey: ['share', 'day-report', date],
    queryFn: () => loadReportsData(date, date),
  }),
  scores: useQuery({
    queryKey: ['share', 'day-scores', date],
    queryFn: () => getDailyScores(date, userId),
  }),
});

export const useShareReport = (start: string, end: string) =>
  useQuery({
    queryKey: ['share', 'week', start, end],
    queryFn: () => loadReportsData(start, end),
  });

export const useShareStreak = () =>
  useQuery({
    queryKey: ['share', 'logging-streak'],
    queryFn: async () =>
      loggingStreakResponseSchema.parse(
        await apiCall('/v2/reports/logging-streak', { method: 'GET' })
      ),
  });

/** Every weigh-in, from the first to today. */
export const useShareWeights = (today: string) =>
  useQuery({
    queryKey: ['share', 'weights', today],
    queryFn: async () => {
      const first = await fetchFirstMeasurementDay();
      return first ? fetchRecentStandardMeasurements(first, today) : [];
    },
  });

/** The GLP-1 medication the progress card can name, with its first dose day. */
export const useShareMedication = (enabled: boolean) =>
  useQuery({
    queryKey: ['share', 'medication'],
    enabled,
    queryFn: async () => {
      const [list, entries] = await Promise.all([
        listMedications({ activeOnly: true }),
        listMedicationEntries(),
      ]);
      const main = list.find((m) => m.is_glp1) ?? null;
      if (!main) return null;
      const days = entries
        .filter((e) => e.medication_id === main.id && e.entry_date)
        .map((e) => String(e.entry_date).slice(0, 10))
        .sort();
      return {
        name: main.display_name || main.name,
        dose: main.dose_amount
          ? `${main.dose_amount} ${main.dose_unit ?? ''}`.trim()
          : null,
        startDate: days[0] ?? null,
      };
    },
  });

/** The latest weight logged on or after a day. */
export const useShareBodyWeight = (from: string, today: string) =>
  useQuery({
    queryKey: ['share', 'body-weight', from],
    queryFn: async () => {
      const rows = await fetchRecentStandardMeasurements(from, today);
      return Number(rows.find((m) => Number(m.weight) > 0)?.weight) || null;
    },
  });

export const useSharePhotos = (
  ids: [string, string],
  read: (blob: Blob) => Promise<string>
) =>
  useQuery({
    queryKey: ['share', 'photos', ...ids],
    queryFn: () =>
      Promise.all(ids.map(async (id) => read(await fetchCheckInPhotoBlob(id)))),
  });
