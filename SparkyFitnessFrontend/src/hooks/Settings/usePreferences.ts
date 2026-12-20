import { useEffect, useRef } from 'react';
import { apiCall } from '@/api/api';
import { preferencesKeys } from '@/api/keys/settings';
import {
  patchUserPreferences,
  upsertUserPreferences,
} from '@/api/Settings/preferences';
import { dailyProgressKeys, diaryReportKeys } from '@/api/keys/diary';
import { goalKeys } from '@/api/keys/goals';
import { useAuth } from '@/hooks/useAuth';
import { reportKeys } from '@/api/keys/reports';
import {
  useQueryClient,
  useMutation,
  useQuery,
  queryOptions,
} from '@tanstack/react-query';

export const preferencesOptions = {
  user: () =>
    queryOptions({
      queryKey: preferencesKeys.user(),
      queryFn: async () => {
        try {
          return await apiCall('/user-preferences', {
            method: 'GET',
            suppress404Toast: true,
          });
        } catch (err: unknown) {
          if (err instanceof Error && err.message.includes('404')) return null;
          throw err;
        }
      },
      staleTime: Infinity,
    }),
  nutrients: () =>
    queryOptions({
      queryKey: preferencesKeys.nutrients(),
      queryFn: () => apiCall('/preferences/nutrient-display'),
    }),
};

export const useUpdatePreferencesMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: upsertUserPreferences,
    onMutate: async (preferences) => {
      if (preferences.adaptive_activity_separate === undefined) return;
      // An inactive pre-save request can otherwise finish after invalidation
      // and make the old calorie target fresh again until the next reload.
      await Promise.all([
        queryClient.cancelQueries({ queryKey: dailyProgressKeys.all }),
        queryClient.cancelQueries({ queryKey: goalKeys.all }),
        queryClient.cancelQueries({ queryKey: diaryReportKeys.all }),
        queryClient.cancelQueries({ queryKey: reportKeys.all }),
      ]);
    },
    onSuccess: async (data, preferences) => {
      queryClient.setQueryData(preferencesKeys.user(), data);
      if (preferences.adaptive_activity_separate !== undefined) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all }),
          queryClient.invalidateQueries({ queryKey: goalKeys.all }),
          queryClient.invalidateQueries({ queryKey: diaryReportKeys.all }),
          queryClient.invalidateQueries({ queryKey: reportKeys.all }),
        ]);
      }
    },
  });
};

/** Saves in flight, across every editor: a recovery read waits for the last. */
let pendingCriticalPowerSaves = 0;

/** The runner's own critical power (watts) and a way to save or clear it. */
export const useRunningCriticalPower = () => {
  const { data } = useQuery(preferencesOptions.user());
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const activeUserId = useRef(user?.activeUserId);
  useEffect(() => {
    activeUserId.current = user?.activeUserId;
  }, [user?.activeUserId]);
  // A partial update: the POST upsert would reset every setting not sent.
  const mutation = useMutation({
    mutationFn: (value: number | null) =>
      patchUserPreferences({ running_critical_power_watts: value }),
    onMutate: async () => {
      pendingCriticalPowerSaves += 1;
      // An older read still in flight must not land after the save.
      await queryClient.cancelQueries({ queryKey: preferencesKeys.user() });
      return activeUserId.current;
    },
    onSettled: (_data, error) => {
      pendingCriticalPowerSaves -= 1;
      // The read was cancelled before the save: bring it back, but only once
      // no other save is in flight that it could overtake.
      if (error && pendingCriticalPowerSaves === 0) {
        void queryClient.invalidateQueries({
          queryKey: preferencesKeys.user(),
        });
      }
    },
    onSuccess: (_response, value, startedFor) => {
      // An answer that lands after the account changed is another account's.
      if (startedFor !== activeUserId.current) return;
      const current = queryClient.getQueryData(preferencesKeys.user());
      if (!current) {
        // Nothing cached yet (the first read was cancelled) or the cache was
        // cleared by a profile switch: read the saved row again.
        void queryClient.invalidateQueries({ queryKey: preferencesKeys.user() });
        return;
      }
      // Only this field: the response is a whole row that may be older than
      // another setting saved in the meantime.
      queryClient.setQueryData(preferencesKeys.user(), {
        ...(current as object),
        running_critical_power_watts: value,
      });
    },
  });
  const watts =
    (data as { running_critical_power_watts?: number | null } | null)
      ?.running_critical_power_watts ?? null;
  return {
    watts,
    isSaving: mutation.isPending,
    save: (value: number | null, onSaved?: () => void) =>
      mutation.mutate(value, { onSuccess: onSaved }),
  };
};
