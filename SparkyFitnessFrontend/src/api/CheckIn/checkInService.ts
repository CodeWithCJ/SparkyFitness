import { apiCall } from '@/api/api';
import {
  CheckInMeasurementsResponse,
  checkInMeasurementsResponseSchema,
  firstMeasurementDayResponseSchema,
  UpdateCheckInMeasurementsRequest,
  CustomCategoriesResponse,
  customCategoriesResponseSchema,
  customMeasurementsResponseSchema,
  CustomMeasurementsResponse,
  UpdateCustomMeasurementsRequest,
  recentCheckInMeasurementsSchema,
  RecentCheckInMeasurementsResponse,
  LatestManualCustomEntry,
  latestManualCustomEntrySchema,
} from '@workspace/shared';
import z from 'zod';

export const loadCustomCategories = async (
  userId?: string
): Promise<CustomCategoriesResponse[]> => {
  const url = userId
    ? `/measurements/custom-categories?userId=${userId}`
    : '/measurements/custom-categories';
  const response = await apiCall(url, {
    method: 'GET',
  });
  return z.array(customCategoriesResponseSchema).parse(response);
};

export const fetchRecentCustomMeasurements = async (): Promise<
  CustomMeasurementsResponse[]
> => {
  const response = await apiCall('/measurements/custom-entries', {
    params: { limit: 20, orderBy: 'entry_timestamp.desc' },
  });
  return z.array(customMeasurementsResponseSchema).parse(response);
};

/** The earliest day with a check-in or custom measurement, or null. */
export const fetchFirstMeasurementDay = async (): Promise<string | null> => {
  const response = await apiCall('/measurements/first-measurement-day', {
    method: 'GET',
  });
  return firstMeasurementDayResponseSchema.parse(response).day;
};

export const fetchRecentStandardMeasurements = async (
  startDate: string,
  endDate: string
): Promise<CheckInMeasurementsResponse[]> => {
  const response = await apiCall(
    `/measurements/check-in-measurements-range/${startDate}/${endDate}`,
    {
      method: 'GET',
      suppress404Toast: true,
    }
  );
  return z.array(checkInMeasurementsResponseSchema).parse(response);
};

export const deleteCustomMeasurement = async (id: string): Promise<void> => {
  await apiCall(`/measurements/custom-entries/${id}`, { method: 'DELETE' });
};

export const updateCheckInMeasurementField = async (payload: {
  id: string;
  field: string;
  value: number | null;
  entry_date: string;
}): Promise<void> => {
  await apiCall(`/measurements/check-in/${payload.id}`, {
    method: 'PUT',
    body: {
      entry_date: payload.entry_date,
      [payload.field]: payload.value,
    },
  });
};

/**
 * Loads measurements with carry-forward semantics: each field holds the
 * latest value recorded on or before the date (steps are same-day only).
 * For only what was actually recorded on the date itself, use
 * loadCheckInMeasurementsForDate.
 */
export const loadLatestCheckInMeasurements = async (
  selectedDate: string,
  options?: { suppressErrorToast?: boolean }
): Promise<CheckInMeasurementsResponse | null> => {
  const response = await apiCall(`/measurements/check-in/${selectedDate}`, {
    method: 'GET',
    suppress404Toast: true,
    ...options,
  });
  // if there are no entries the backend returns an empty object
  if (!response || Object.keys(response).length === 0) {
    return null;
  }
  return checkInMeasurementsResponseSchema.parse(response);
};

/**
 * Loads only the measurements recorded on the given date — no carry-forward
 * from earlier days.
 */
export const loadCheckInMeasurementsForDate = async (
  selectedDate: string
): Promise<CheckInMeasurementsResponse | null> => {
  const rows = await fetchRecentStandardMeasurements(
    selectedDate,
    selectedDate
  );
  return rows[0] ?? null;
};

/**
 * Latest manual value per custom category on or before the given day.
 *
 * One request resolves every category server-side, which is what lets the
 * check-in show a previous-value hint per custom category without an N+1 query.
 * The server filters to manual sources, so a health-sync sample is never
 * returned as something the user could adopt.
 */
export const loadLatestManualCustomEntriesOnOrBefore = async (
  selectedDate: string
): Promise<LatestManualCustomEntry[]> => {
  const response = await apiCall(
    `/measurements/custom-entries/latest-manual-on-or-before-date?date=${encodeURIComponent(selectedDate)}`,
    { method: 'GET', suppress404Toast: true }
  );
  return z.array(latestManualCustomEntrySchema).parse(response ?? []);
};

export const loadExistingCustomMeasurements = async (
  selectedDate: string
): Promise<CustomMeasurementsResponse[]> => {
  const response = await apiCall(
    `/measurements/custom-entries/${selectedDate}`,
    {
      method: 'GET',
      suppress404Toast: true,
    }
  );
  return z.array(customMeasurementsResponseSchema).parse(response);
};

export const saveCheckInMeasurements = async (
  payload: UpdateCheckInMeasurementsRequest
): Promise<CheckInMeasurementsResponse | null> => {
  const response = await apiCall('/measurements/check-in', {
    method: 'POST',
    body: payload,
  });
  // Older servers can acknowledge a write without returning a complete row.
  return checkInMeasurementsResponseSchema.safeParse(response).data ?? null;
};

export const saveCustomMeasurement = async (
  payload: UpdateCustomMeasurementsRequest & { expected_unit?: string }
): Promise<void> => {
  await apiCall('/measurements/custom-entries', {
    method: 'POST',
    body: payload,
  });
};

export const getMostRecentMeasurement = async (
  measurementType: string,
  onDate?: string
): Promise<RecentCheckInMeasurementsResponse | null> => {
  // `onDate` pins the lookup to a single day instead of the newest value ever
  // recorded. Used for measured BMR, which only applies on the day it was taken.
  const response = await apiCall(
    `/measurements/most-recent/${measurementType}${
      onDate ? `?date=${encodeURIComponent(onDate)}` : ''
    }`
  );

  // if there are no entries the backend returns an empty object
  if (!response || Object.keys(response).length === 0) {
    return null;
  }
  return recentCheckInMeasurementsSchema.parse(response);
};

/**
 * What `/measurements/custom-measurements-range` sends per row: only the
 * columns it selects, with the day and time as `date` / `timestamp` (newer
 * servers add `entry_date` / `entry_timestamp` too). It is not the full custom
 * measurement, so `customMeasurementsResponseSchema` does not apply.
 */
const customMeasurementRangeRowSchema = z.object({
  category_id: z.string().optional(),
  date: z.string().nullish(),
  entry_date: z.string().nullish(),
  timestamp: z.string().nullish(),
  entry_timestamp: z.string().nullish(),
  value: z.union([z.string(), z.number()]),
});
export type CustomMeasurementRangeRow = z.infer<
  typeof customMeasurementRangeRowSchema
>;

/** One category's custom measurements between two days (inclusive). */
export const fetchCustomMeasurementsRange = async (
  categoryId: string,
  startDate: string,
  endDate: string
): Promise<CustomMeasurementRangeRow[]> => {
  const response = await apiCall(
    `/measurements/custom-measurements-range/${encodeURIComponent(categoryId)}/${startDate}/${endDate}`,
    { method: 'GET' }
  );
  return z.array(customMeasurementRangeRowSchema).parse(response);
};

export const fetchCustomEntries = async (
  categoryId: string,
  userId?: string
) => {
  const params = new URLSearchParams({ category_id: categoryId });
  if (userId) params.append('userId', userId);

  return apiCall(`/measurements/custom-entries?${params.toString()}`, {
    method: 'GET',
  });
};

export const createCustomCategory = async (body: {
  name: string;
  display_name: string;
  measurement_type: string;
  data_type: string;
}): Promise<CustomCategoriesResponse> => {
  return apiCall('/measurements/custom-categories', {
    method: 'POST',
    body,
  });
};

// Per-record outcome contract returned by processHealthData. A 200 with a
// non-empty `errors` array means the remaining rows were still saved.
export interface HealthDataImportResult {
  message: string;
  processed: Array<{ type?: string; status: string; data?: unknown }>;
  errors: Array<{ error: string; entry?: unknown }>;
  skipped: Array<{ reason: string; entry?: unknown }>;
}

export const importHealthDataCsv = async (
  items: Array<Record<string, unknown>>
): Promise<HealthDataImportResult> => {
  return apiCall('/measurements/import-health-data', {
    method: 'POST',
    body: { items },
  });
};

/** The last weight (kg) logged on or before a day; null when there is none. */
export const getWeightOnOrBefore = async (
  date: string
): Promise<number | null> => {
  const response = await apiCall(
    `/measurements/check-in/latest-on-or-before-date?date=${encodeURIComponent(date)}`,
    // An extra figure on a ride: someone without check-in access just goes without.
    { suppressErrorToast: true }
  );
  const parsed = z
    .object({ weight: z.coerce.number().positive().nullish() })
    .safeParse(response);
  return parsed.success ? (parsed.data.weight ?? null) : null;
};
