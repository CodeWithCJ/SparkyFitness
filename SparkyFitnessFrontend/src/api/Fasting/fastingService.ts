import { api } from '@/api/api';
import type { FastingOutcomeFields } from '@workspace/shared';
import { FastingLog } from '@/types/fasting';

interface FastingStats {
  total_completed_fasts: string; // Postgres returns bigints as strings sometimes
  total_minutes_fasted: string;
  average_duration_minutes: string;
}

export const startFast = async (
  startTime: Date,
  targetEndTime: Date,
  fastingType: string
): Promise<FastingLog> => {
  const response = await api.post('/fasting/start', {
    body: {
      start_time: startTime.toISOString(),
      target_end_time: targetEndTime.toISOString(),
      fasting_type: fastingType,
    },
  });
  return response;
};

export const endFast = async (
  id: string,
  startTime: Date,
  endTime: Date,
  weight?: number,
  mood?: { value: number; notes: string },
  outcome?: FastingOutcomeFields
): Promise<FastingLog> => {
  const response = await api.post('/fasting/end', {
    body: {
      id,
      start_time: startTime.toISOString(),
      end_time: endTime.toISOString(),
      weight,
      mood,
      ...outcome,
    },
  });
  return response;
};

/** Adds a fast that already happened (#2502). */
export const addManualFast = async (
  startTime: Date,
  endTime: Date,
  fastingType: string,
  outcome?: FastingOutcomeFields
): Promise<FastingLog> => {
  const response = await api.post('/fasting/manual', {
    body: {
      start_time: startTime.toISOString(),
      end_time: endTime.toISOString(),
      fasting_type: fastingType,
      ...outcome,
    },
  });
  return response;
};

export const getCurrentFast = async (): Promise<FastingLog | null> => {
  const response = await api.get('/fasting/current');
  return response;
};

export const getFastingHistory = async (
  limit: number = 20,
  offset: number = 0
): Promise<FastingLog[]> => {
  const response = await api.get('/fasting/history', {
    params: { limit, offset },
  });
  return response || [];
};

export const getFastingStats = async (): Promise<FastingStats> => {
  const response = await api.get('/fasting/stats');
  return response;
};

// Get fasting logs within a date range (inclusive)
export const getFastingDataRange = async (
  startDate: string,
  endDate: string
): Promise<FastingLog[]> => {
  const response = await api.get(
    `/fasting/history/range/${startDate}/${endDate}`
  );
  return response || [];
};

export const updateFast = async (
  id: string,
  updates: Partial<FastingLog>
): Promise<FastingLog> => {
  const response = await api.put(`/fasting/${id}`, { body: updates });
  return response;
};

export const deleteFast = async (id: string): Promise<{ message: string }> => {
  const response = await api.delete(`/fasting/${id}`);
  return response;
};

export const getFastingPreferences = async () => {
  const response = await api.get('/fasting/preferences');
  return response;
};

export const updateFastingPreferences = async (
  updates: Record<string, unknown>
) => {
  const response = await api.put('/fasting/preferences', { body: updates });
  return response;
};
