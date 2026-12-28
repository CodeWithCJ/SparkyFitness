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
      // The server reads the saved zone, so findings from the old one are stale.
      if (preferences.timezone !== undefined) {
        await queryClient.invalidateQueries({ queryKey: reportKeys.all });
      }
    },
  });
};

/** Saves in flight, across every editor: a recovery read waits for the last. */
let pendingPowerThresholdSaves = 0;
/** Set when a save left the cache possibly behind the server. */
let powerThresholdNeedsReread = false;

type PowerThresholdField = 'running_critical_power_watts' | 'cycling_ftp_watts';

/** Counts the saves started per field, so only the newest of a field writes it. */
const latestPowerThresholdSave: Record<PowerThresholdField, number> = {
  running_critical_power_watts: 0,
  cycling_ftp_watts: 0,
};

/** One of the person's own threshold powers, and a way to save or clear it. */
const usePowerThreshold = (field: PowerThresholdField) => {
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
      patchUserPreferences({ [field]: value }),
    onMutate: async () => {
      pendingPowerThresholdSaves += 1;
      const query = queryClient
        .getQueryCache()
        .find({ queryKey: preferencesKeys.user() });
      // Taken now: a save started in the same tick must not read this one's.
      const order = (latestPowerThresholdSave[field] += 1);
      // A read still in flight is cancelled below, which may be the recovery
      // read for an earlier save: keep that need until a read completes.
      if (queryClient.isFetching({ queryKey: preferencesKeys.user() }) > 0) {
        powerThresholdNeedsReread = true;
      }
      // An older read still in flight must not land after the save.
      await queryClient.cancelQueries({ queryKey: preferencesKeys.user() });
      return {
        startedFor: activeUserId.current,
        // A profile switch clears the cache, so its query is a new object:
        // this one stays correct after the editor that saved has unmounted.
        query,
        order,
      };
    },
    onSuccess: (_response, value, saved) => {
      // An answer that lands after the account changed is another account's,
      // and one from a save that a later save has replaced is out of date.
      if (saved.startedFor !== activeUserId.current) return;
      const now = queryClient
        .getQueryCache()
        .find({ queryKey: preferencesKeys.user() });
      if (now !== saved.query) {
        powerThresholdNeedsReread = true;
        return;
      }
      if (saved.order !== latestPowerThresholdSave[field]) return;
      const current = queryClient.getQueryData(preferencesKeys.user());
      if (!current) return;
      // Only this field: the response is a whole row that may be older than
      // another setting saved in the meantime.
      queryClient.setQueryData(preferencesKeys.user(), {
        ...(current as object),
        [field]: value,
      });
    },
    onSettled: (_data, error, _value, saved) => {
      pendingPowerThresholdSaves -= 1;
      // The saved row needs reading again when a save failed, nothing is
      // cached (the first read was cancelled, or a profile switch cleared it)
      // or a save's answer was dropped for a newer one. The read waits until
      // no save is in flight, so it cannot overtake one.
      const superseded = saved?.order !== latestPowerThresholdSave[field];
      const cached = queryClient.getQueryData(preferencesKeys.user());
      if (error || superseded || !cached) {
        powerThresholdNeedsReread = true;
      }
      if (pendingPowerThresholdSaves === 0 && powerThresholdNeedsReread) {
        powerThresholdNeedsReread = false;
        void queryClient.invalidateQueries({
          queryKey: preferencesKeys.user(),
        });
      }
    },
  });
  const watts =
    (data as Partial<Record<PowerThresholdField, number | null>> | null)?.[
      field
    ] ?? null;
  return {
    watts,
    isSaving: mutation.isPending,
    save: (value: number | null, onSaved?: () => void) =>
      mutation.mutate(value, { onSuccess: onSaved }),
  };
};

/** The runner's own critical power (watts). */
export const useRunningCriticalPower = () =>
  usePowerThreshold('running_critical_power_watts');

/** The rider's own threshold power (FTP, watts). */
export const useCyclingFtp = () => usePowerThreshold('cycling_ftp_watts');
