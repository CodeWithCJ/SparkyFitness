import { useCallback, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  correctionsForDay,
  isValidTimeZone,
  todayInZone,
  type CanonicalMuscle,
  type MuscleRecoveryLabel,
  type StoredRecoveryCorrections,
} from '@workspace/shared';
import { getActiveServerConfig } from '../services/storage';
import { getTodayDate } from '../utils/dateUtils';
import { recoveryCorrectionsQueryKey } from './queryKeys';
import { usePreferences } from './usePreferences';
import { useProfile } from './useProfile';

async function readStored(userId: string): Promise<unknown> {
  const raw = await AsyncStorage.getItem(await storageKey(userId));
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function storageKey(userId: string): Promise<string> {
  const config = await getActiveServerConfig();
  return `@Recovery:corrections:${config?.id ?? ''}:${userId}`;
}

/**
 * Muscle labels the person corrected for today. Kept on this phone, per server
 * and account, and gone when the day changes in the profile's timezone.
 */
export function useRecoveryCorrections() {
  const queryClient = useQueryClient();
  const { profile } = useProfile();
  const { preferences } = usePreferences();
  const userId = profile?.id;
  const timezone = preferences?.timezone;
  const today =
    timezone && isValidTimeZone(timezone)
      ? todayInZone(timezone)
      : getTodayDate();

  const { data: stored } = useQuery({
    queryKey: recoveryCorrectionsQueryKey(userId),
    queryFn: () => readStored(userId!),
    enabled: userId != null,
    networkMode: 'always',
    staleTime: Infinity,
  });

  const corrections = useMemo(
    () => correctionsForDay(stored, today),
    [stored, today]
  );

  /** `null` goes back to the estimate. */
  const setCorrection = useCallback(
    async (muscle: CanonicalMuscle, label: MuscleRecoveryLabel | null) => {
      if (userId == null) return;
      const queryKey = recoveryCorrectionsQueryKey(userId);
      // A first read still under way must not put the old labels back.
      await queryClient.cancelQueries({ queryKey });
      const { [muscle]: _previous, ...others } = correctionsForDay(
        queryClient.getQueryData(queryKey) ?? (await readStored(userId)),
        today
      );
      const next: StoredRecoveryCorrections = {
        day: today,
        labels: label === null ? others : { ...others, [muscle]: label },
      };
      queryClient.setQueryData(queryKey, next);
      await AsyncStorage.setItem(
        await storageKey(userId),
        JSON.stringify(next)
      );
    },
    [queryClient, today, userId]
  );

  return { corrections, setCorrection };
}
