import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type {
  CustomReportMetricKey,
  SaveCustomReportBody,
} from '@workspace/shared';
import {
  deleteCustomReport,
  getCustomReportData,
  listCustomReports,
  saveCustomReport,
} from '@/api/Reports/customReportsApi';
import { HttpApiError } from '@/api/api';
import { reportKeys } from '@/api/keys/reports';
import { useActiveUser } from '@/contexts/ActiveUserContext';

// Saved reports are the signed-in person's own: the server refuses anyone acting on
// their behalf, so nothing is requested then.

export const useCustomReportList = (enabled = true) => {
  const { t } = useTranslation();
  const { activeUserId: userId, isActingOnBehalf } = useActiveUser();
  return useQuery({
    queryKey: reportKeys.customReports(userId ?? undefined),
    queryFn: listCustomReports,
    enabled: !!userId && !isActingOnBehalf && enabled,
    meta: {
      errorMessage: t(
        'reports.custom.loadListFailed',
        "Couldn't load your saved reports."
      ),
    },
  });
};

/** Saves a new report, or the one `id` names; every saved list is refreshed. */
export const useSaveCustomReport = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, id }: { body: SaveCustomReportBody; id?: string }) =>
      saveCustomReport(body, id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['reports', 'customReports'],
      });
    },
  });
};

export const useDeleteCustomReport = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteCustomReport,
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['reports', 'customReports'],
      });
    },
    meta: {
      successMessage: t('reports.custom.deleted', 'Report deleted.'),
      errorMessage: t(
        'reports.custom.deleteFailed',
        "Couldn't delete this report."
      ),
    },
  });
};

/** The daily values behind a report over the Reports page's range. */
export const useCustomReportData = (
  metrics: readonly CustomReportMetricKey[],
  startDate: string,
  endDate: string,
  enabled: boolean = true,
  categories: readonly string[] = []
) => {
  const { t } = useTranslation();
  const { activeUserId: userId, isActingOnBehalf } = useActiveUser();
  return useQuery({
    queryKey: reportKeys.customReportData(
      [...metrics, ...categories],
      startDate,
      endDate,
      userId ?? undefined
    ),
    queryFn: () => getCustomReportData(metrics, startDate, endDate, categories),
    enabled:
      enabled &&
      !!userId &&
      !isActingOnBehalf &&
      metrics.length + categories.length > 0 &&
      Boolean(startDate && endDate),
    staleTime: 60_000,
    meta: {
      errorMessage: t(
        'reports.custom.loadDataFailed',
        "Couldn't load the data for this report."
      ),
    },
  });
};

/** What a refused save means for the dialog: a name taken, the limit reached, or anything else. */
export const customReportSaveErrorKind = (
  error: unknown
): 'nameTaken' | 'limit' | 'other' => {
  if (error instanceof HttpApiError) {
    if (error.code === 'REPORT_NAME_TAKEN') return 'nameTaken';
    if (error.code === 'REPORT_LIMIT') return 'limit';
  }
  return 'other';
};
