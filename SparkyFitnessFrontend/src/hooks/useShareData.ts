/**
 * The data behind the share cards, read only while a share dialog is open.
 * `gcTime: 0` drops it on close, so a card is never built from a diary that
 * has changed since.
 */
import { useQuery } from '@tanstack/react-query';
import {
  bodyWeightOnDay,
  loggingStreakResponseSchema,
} from '@workspace/shared';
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
    gcTime: 0,
    queryKey: ['share', 'day', date],
    queryFn: () => loadDailySummary(date),
  }),
  report: useQuery({
    gcTime: 0,
    queryKey: ['share', 'day-report', date],
    queryFn: () => loadReportsData(date, date),
  }),
  scores: useQuery({
    gcTime: 0,
    queryKey: ['share', 'day-scores', date],
    queryFn: () => getDailyScores(date, userId),
  }),
});

export const useShareWeek = (start: string, days: string[]) =>
  useQuery({
    gcTime: 0,
    queryKey: ['share', 'week', start],
    queryFn: async () => {
      const [report, summaries] = await Promise.all([
        loadReportsData(start, days[days.length - 1]!),
        Promise.all(days.map((day) => loadDailySummary(day))),
      ]);
      return { report, summaries };
    },
  });

export const useShareStreak = () =>
  useQuery({
    gcTime: 0,
    queryKey: ['share', 'logging-streak'],
    queryFn: async () =>
      loggingStreakResponseSchema.parse(
        await apiCall('/v2/reports/logging-streak', { method: 'GET' })
      ),
  });

const readWeighIns = async (today: string) => {
  const first = await fetchFirstMeasurementDay();
  return first && first <= today
    ? fetchRecentStandardMeasurements(first, today)
    : [];
};

/** Every weigh-in, from the first to today. */
export const useShareWeights = (today: string) =>
  useQuery({
    gcTime: 0,
    queryKey: ['share', 'weights', today],
    queryFn: () => readWeighIns(today),
  });

/** The GLP-1 medication the progress card can name, with its first dose day. */
export const useShareMedication = (enabled: boolean) =>
  useQuery({
    gcTime: 0,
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

/** The latest weight logged on or before a day, as of a record set that day. */
export const useShareBodyWeight = (day: string) =>
  useQuery({
    gcTime: 0,
    queryKey: ['share', 'body-weight', day],
    queryFn: async () => {
      const latest = (await readWeighIns(day))
        .filter((m) => Number(m.weight) > 0)
        .sort((a, b) =>
          String(b.entry_date).localeCompare(String(a.entry_date))
        )[0];
      return Number(latest?.weight) || null;
    },
  });

/** The body weight a bodyweight exercise's volume counts on a day. */
export const useShareWeightOnDay = (
  day: string,
  today: string,
  enabled: boolean
) =>
  useQuery({
    gcTime: 0,
    queryKey: ['share', 'weight-on-day', day, today],
    enabled,
    queryFn: async () =>
      bodyWeightOnDay(
        (await readWeighIns(today)).map((m) => ({
          date: String(m.entry_date).slice(0, 10),
          weightKg: Number(m.weight),
        })),
        day
      ),
  });

export const useSharePhotos = (
  ids: [string, string],
  read: (blob: Blob) => Promise<string>
) =>
  useQuery({
    gcTime: 0,
    queryKey: ['share', 'photos', ...ids],
    queryFn: () =>
      Promise.all(ids.map(async (id) => read(await fetchCheckInPhotoBlob(id)))),
  });
