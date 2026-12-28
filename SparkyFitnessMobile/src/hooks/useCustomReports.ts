import { useCallback, useMemo } from 'react';
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  buildCustomReportRows,
  customReportCategoriesUsed,
  customReportMetricsUsed,
  medicationDoseMarks,
  toWeekStart,
  type CustomReportResponse,
  type CustomReportRow,
  type MedicationDoseMark,
  type MedicationEntry,
  type SaveCustomReportBody,
} from '@workspace/shared';
import {
  deleteCustomReport,
  fetchCustomReportData,
  fetchCustomReports,
  saveCustomReport,
} from '../services/api/customReportsApi';
import { readMedicationEntries } from '../offline/medicationOffline';
import { ApiError } from '../services/api/errors';
import { normalizeWeightUnit } from '../utils/workoutSession';
import {
  customReportDataQueryKey,
  customReportDataQueryKeyRoot,
  customReportsQueryKey,
  medicationDoseHistoryQueryKey,
} from './queryKeys';
import { useToday } from './useDeviceClock';
import { useEnergyUnit } from './useEnergyUnit';
import { useMedications } from './useMedications';
import { useMobileFeatures } from './useMobileFeatures';
import { usePreferences } from './usePreferences';
import { useRefetchOnFocus } from './useRefetchOnFocus';

const NO_REPORTS: CustomReportResponse[] = [];
const NO_ROWS: CustomReportRow[] = [];
const NO_IDS: string[] = [];
const NO_MARKS: MedicationDoseMark[] = [];

/** Every medication's doses, or null until all are read: half a history draws wrong marks. */
const combineDoses = (
  results: { data: MedicationEntry[] | undefined }[]
): MedicationEntry[] | null =>
  results.every((result) => result.data !== undefined)
    ? results.flatMap((result) => result.data ?? [])
    : null;

const isNotFound = (error: unknown): boolean =>
  error instanceof ApiError && error.statusCode === 404;

/**
 * The person's saved reports. They are built on the web, so a server from before custom
 * reports (a 404) is reported as `serverTooOld` rather than as a failure.
 */
export function useCustomReportList(options: { enabled?: boolean } = {}) {
  const enabled = options.enabled ?? true;
  const query = useQuery({
    queryKey: customReportsQueryKey,
    queryFn: fetchCustomReports,
    enabled,
  });
  // The default staleTime is Infinity, so a report saved on the web shows on focus.
  useRefetchOnFocus(query.refetch, enabled);

  const serverTooOld = isNotFound(query.error);
  return {
    reports: query.data ?? NO_REPORTS,
    isLoading: query.isLoading,
    isError: query.isError && !serverTooOld,
    serverTooOld,
    refetch: query.refetch,
  };
}

interface UseCustomReportRowsOptions {
  report: CustomReportResponse | undefined;
  startDate: string;
  endDate: string;
}

/**
 * One report's table over a window: the daily values of the metrics it reads, then the
 * shared `buildCustomReportRows` (smoothing, buckets and formulas), in the account's
 * energy and weight units and first day of the week.
 */
export function useCustomReportRows({
  report,
  startDate,
  endDate,
}: UseCustomReportRowsOptions) {
  const { preferences } = usePreferences();
  const energyUnit = useEnergyUnit();
  const weightUnit = normalizeWeightUnit(preferences?.default_weight_unit);
  const firstDayOfWeek = toWeekStart(preferences?.first_day_of_week);

  const metrics = useMemo(
    () => (report ? customReportMetricsUsed(report.config) : []),
    [report]
  );
  const categories = useMemo(
    () => (report ? customReportCategoriesUsed(report.config) : []),
    [report]
  );
  const enabled =
    report !== undefined && metrics.length + categories.length > 0;
  const query = useQuery({
    queryKey: customReportDataQueryKey(
      [...metrics, ...categories],
      startDate,
      endDate
    ),
    queryFn: () =>
      fetchCustomReportData(metrics, startDate, endDate, categories),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);

  const rows = useMemo(
    () =>
      report && query.data
        ? buildCustomReportRows(report.config, query.data.metrics, {
            firstDayOfWeek,
            units: { energyUnit, weightUnit },
            categories: query.data.categories,
          })
        : NO_ROWS,
    [report, query.data, firstDayOfWeek, energyUnit, weightUnit]
  );

  return {
    rows,
    categories: query.data?.categories,
    units: { energyUnit, weightUnit },
    firstDayOfWeek,
    isLoading: enabled && query.isLoading,
    isError: query.isError && !isNotFound(query.error),
    serverTooOld: isNotFound(query.error),
    refetch: query.refetch,
  };
}

/**
 * The days in the window on which a medication the report names started, changed dose or
 * stopped. Doses are read over the whole history, because an earlier one decides whether
 * the first dose in the window is a start; they come from the server only, so a long
 * history is not kept on the phone. Nothing is read while Medications is off, or for a
 * report that names none; without them the chart is drawn as before.
 */
export function useCustomReportMedicationMarks({
  report,
  startDate,
  endDate,
}: UseCustomReportRowsOptions): MedicationDoseMark[] {
  const today = useToday();
  const { isEnabled } = useMobileFeatures();
  const ids = isEnabled('medications')
    ? (report?.config.medicationIds ?? NO_IDS)
    : NO_IDS;
  const wanted = ids.length > 0;
  const { data: medications } = useMedications({ enabled: wanted });
  const entries = useQueries({
    queries: ids.map((medicationId) => ({
      queryKey: medicationDoseHistoryQueryKey(medicationId),
      queryFn: () => readMedicationEntries({ medicationId }, { fresh: true }),
    })),
    combine: combineDoses,
  });
  // The doses are kept as read until told otherwise, so a correction made elsewhere is
  // read again when the screen is back in front, as the report's own rows are.
  const queryClient = useQueryClient();
  const refetchDoses = useCallback(() => {
    for (const medicationId of ids) {
      void queryClient.refetchQueries({
        queryKey: medicationDoseHistoryQueryKey(medicationId),
      });
    }
  }, [queryClient, ids]);
  useRefetchOnFocus(refetchDoses, wanted);

  return useMemo(() => {
    if (!wanted || !medications || !entries) return NO_MARKS;
    return medicationDoseMarks(
      entries,
      medications.filter((medication) => ids.includes(medication.id)),
      { today }
    ).filter((mark) => mark.date >= startDate && mark.date <= endDate);
  }, [wanted, ids, medications, entries, today, startDate, endDate]);
}

/** A saved or edited report changes both the list and the values it plots. */
function useInvalidateCustomReports() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: customReportsQueryKey }),
      queryClient.invalidateQueries({ queryKey: customReportDataQueryKeyRoot }),
    ]);
}

/** Creates a report, or replaces the one `id` names with the whole definition. */
export function useSaveCustomReport() {
  const invalidate = useInvalidateCustomReports();
  return useMutation({
    mutationFn: ({ body, id }: { body: SaveCustomReportBody; id?: string }) =>
      saveCustomReport(body, id),
    onSuccess: invalidate,
  });
}

export function useDeleteCustomReport() {
  const invalidate = useInvalidateCustomReports();
  return useMutation({
    mutationFn: (id: string) => deleteCustomReport(id),
    onSuccess: invalidate,
  });
}
