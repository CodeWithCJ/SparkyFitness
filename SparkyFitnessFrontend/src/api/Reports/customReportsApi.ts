import { apiCall } from '@/api/api';
import {
  customReportDataResponseSchema,
  customReportResponseSchema,
  type CustomReportDataResponse,
  type CustomReportMetricKey,
  type CustomReportResponse,
  type SaveCustomReportBody,
} from '@workspace/shared';
import { warn } from '@/utils/logging';
import { getUserLoggingLevel } from '@/utils/userPreferences';

/**
 * The person's saved reports. One that no longer reads (a metric a later version
 * dropped, say) is left out of the list rather than failing the whole list.
 */
export const listCustomReports = async (): Promise<CustomReportResponse[]> => {
  const response = await apiCall('/v2/custom-reports', { method: 'GET' });
  const raw: unknown[] = Array.isArray(response?.reports)
    ? response.reports
    : [];
  const reports: CustomReportResponse[] = [];
  for (const item of raw) {
    const parsed = customReportResponseSchema.safeParse(item);
    if (parsed.success) reports.push(parsed.data);
    else
      warn(
        getUserLoggingLevel(),
        'Skipping a saved report that no longer reads',
        parsed.error
      );
  }
  return reports;
};

/**
 * Saves a new report, or replaces the one `id` names. A refusal (a name already taken,
 * the limit, a formula that does not read) is shown in the dialog, so no toast.
 */
export const saveCustomReport = async (
  body: SaveCustomReportBody,
  id?: string
): Promise<CustomReportResponse> => {
  const response = await apiCall(
    id ? `/v2/custom-reports/${id}` : '/v2/custom-reports',
    { method: id ? 'PUT' : 'POST', body, suppressErrorToast: true }
  );
  return customReportResponseSchema.parse(response);
};

export const deleteCustomReport = async (id: string): Promise<void> => {
  await apiCall(`/v2/custom-reports/${id}`, { method: 'DELETE' });
};

/** Each metric's stored value by day over the range (mood 10-100, energy in kcal, weights in kg). */
export const getCustomReportData = async (
  metrics: readonly CustomReportMetricKey[],
  startDate: string,
  endDate: string,
  categories: readonly string[] = []
): Promise<CustomReportDataResponse> => {
  const response = await apiCall('/v2/custom-reports/data', {
    method: 'GET',
    params: {
      metrics: metrics.join(','),
      ...(categories.length > 0 ? { categories: categories.join(',') } : {}),
      startDate,
      endDate,
    },
  });
  return customReportDataResponseSchema.parse(response);
};
