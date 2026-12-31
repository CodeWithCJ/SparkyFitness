import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  correctionsForDay,
  todayInZone,
  type CanonicalMuscle,
  type MuscleRecoveryLabel,
  type StoredRecoveryCorrections,
} from '@workspace/shared';
import { recoveryCorrectionsKeys } from '@/api/keys/exercises';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useAuth } from '@/hooks/useAuth';

const storageKey = (userId: string) => `recoveryCorrections:${userId}`;

function readStored(userId: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(storageKey(userId)) ?? 'null');
  } catch {
    return null;
  }
}

/**
 * Muscle labels the person corrected for today. Kept in this browser for their
 * own account, and gone when the day changes in the profile's timezone. They
 * are never read or set while acting for someone else.
 */
export function useRecoveryCorrections() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { isActingOnBehalf } = useActiveUser();
  const { timezone } = usePreferences();
  const today = todayInZone(timezone);
  const userId = isActingOnBehalf ? undefined : user?.id;

  const { data: stored } = useQuery({
    queryKey: recoveryCorrectionsKeys.forUser(userId),
    queryFn: () => readStored(userId!),
    enabled: !!userId,
    networkMode: 'always',
    staleTime: Infinity,
  });
  const corrections = useMemo(
    () => (userId ? correctionsForDay(stored, today) : {}),
    [stored, today, userId]
  );

  /** `null` goes back to the estimate. */
  const setCorrection = useCallback(
    (muscle: CanonicalMuscle, label: MuscleRecoveryLabel | null) => {
      if (!userId) return;
      const { [muscle]: _previous, ...others } = correctionsForDay(
        readStored(userId),
        today
      );
      const next: StoredRecoveryCorrections = {
        day: today,
        labels: label === null ? others : { ...others, [muscle]: label },
      };
      try {
        localStorage.setItem(storageKey(userId), JSON.stringify(next));
      } catch {
        // Storage is full or blocked: the label holds until the page closes.
      }
      const queryKey = recoveryCorrectionsKeys.forUser(userId);
      // A first read still under way must not put the old labels back.
      void queryClient
        .cancelQueries({ queryKey })
        .then(() => queryClient.setQueryData(queryKey, next));
    },
    [queryClient, today, userId]
  );

  return { corrections, setCorrection: userId ? setCorrection : undefined };
}
