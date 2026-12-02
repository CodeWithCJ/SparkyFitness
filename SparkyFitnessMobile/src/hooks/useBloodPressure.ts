import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  averageBloodPressure,
  instantHourMinute,
  instantToDay,
  type BloodPressureCreate,
  type BloodPressureUpdate,
  type TimedBloodPressureReading,
} from '@workspace/shared';
import {
  createBloodPressure,
  deleteBloodPressure,
  fetchVitals,
  updateBloodPressure,
} from '../services/api/bloodPressureApi';
import {
  bloodPressureRangeQueryKey,
  bloodPressureRootQueryKey,
} from './queryKeys';
import { addDays } from '../utils/dateUtils';
import { RANGE_DAYS } from '../types/healthTrends';
import type {
  BloodPressureTrendPoint,
  HealthTrendDateRange,
} from '../types/healthTrends';
import { useDeviceTimezone, useToday } from './useDeviceClock';
import { useRefetchOnFocus } from './useRefetchOnFocus';

export interface BloodPressureReading extends TimedBloodPressureReading {
  id: string;
  at: number;
  pulse: number | null;
  arm: string | null;
  bodyPosition: string | null;
  note: string | null;
  /** Only readings logged by hand can be edited; synced ones are rewritten by the sync. */
  manual: boolean;
}

/** The blood pressure readings of a range, oldest first, in the device's timezone. */
export function useBloodPressureRange(
  startDate: string,
  endDate: string,
  { enabled = true }: { enabled?: boolean } = {}
) {
  const query = useQuery({
    queryKey: bloodPressureRangeQueryKey(startDate, endDate),
    queryFn: () => fetchVitals(startDate, endDate),
    enabled,
  });
  const timezone = useDeviceTimezone();
  const readings = useMemo<BloodPressureReading[]>(() => {
    const rows: BloodPressureReading[] = [];
    for (const row of query.data ?? []) {
      if (row.systolic_mmhg == null || row.diastolic_mmhg == null) continue;
      const at = new Date(row.timestamp).getTime();
      rows.push({
        id: row.id,
        at,
        date: instantToDay(at, timezone),
        hour: instantHourMinute(at, timezone).hour,
        systolic: Number(row.systolic_mmhg),
        diastolic: Number(row.diastolic_mmhg),
        pulse: row.pulse_bpm == null ? null : Number(row.pulse_bpm),
        arm: row.arm ?? null,
        bodyPosition: row.body_position ?? null,
        note: row.note ?? null,
        manual: row.source_provider === 'manual',
      });
    }
    return rows.sort((a, b) => a.at - b.at);
  }, [query.data, timezone]);
  return { ...query, readings };
}

/**
 * One point per day that holds a reading, for the Health Trends pager: the day's readings
 * averaged by the shared `averageBloodPressure`, oldest first. Sparse, not zero-filled: a
 * day with no reading is a gap in the line, as it is for weight and VO2 max.
 */
export function useBloodPressureTrendRange({
  range,
  enabled = true,
}: {
  range: HealthTrendDateRange;
  enabled?: boolean;
}) {
  // `useToday`, not `getTodayDate()`: a Dashboard left open across midnight moves its
  // window on instead of keeping the day it mounted on.
  const today = useToday();
  const startDate = addDays(today, -(RANGE_DAYS[range] - 1));
  const { readings, isLoading, isError, refetch } = useBloodPressureRange(
    startDate,
    today,
    { enabled }
  );
  useRefetchOnFocus(refetch, enabled);

  const bloodPressureData = useMemo<BloodPressureTrendPoint[]>(() => {
    const byDay = new Map<string, BloodPressureReading[]>();
    for (const reading of readings) {
      const day = byDay.get(reading.date);
      if (day) day.push(reading);
      else byDay.set(reading.date, [reading]);
    }
    const points: BloodPressureTrendPoint[] = [];
    for (const [day, dayReadings] of byDay) {
      const average = averageBloodPressure(dayReadings);
      if (!average) continue;
      points.push({
        day,
        systolic: average.systolic,
        diastolic: average.diastolic,
        readings: average.count,
      });
    }
    return points.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  }, [readings]);

  return {
    bloodPressureData,
    // A disabled query is "pending" with no fetch; only a real load counts.
    isLoading: enabled && isLoading,
    isError,
    refetch,
  };
}

const useInvalidateBloodPressure = () => {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: bloodPressureRootQueryKey });
};

export function useCreateBloodPressure() {
  const invalidate = useInvalidateBloodPressure();
  return useMutation({
    mutationFn: (body: BloodPressureCreate) => createBloodPressure(body),
    onSuccess: invalidate,
  });
}

export function useUpdateBloodPressure() {
  const invalidate = useInvalidateBloodPressure();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: BloodPressureUpdate }) =>
      updateBloodPressure(id, body),
    onSuccess: invalidate,
  });
}

export function useDeleteBloodPressure() {
  const invalidate = useInvalidateBloodPressure();
  return useMutation({
    mutationFn: (id: string) => deleteBloodPressure(id),
    onSuccess: invalidate,
  });
}
