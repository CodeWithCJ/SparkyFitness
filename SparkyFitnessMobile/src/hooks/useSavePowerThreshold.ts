import { useMutation, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import { accountGeneration } from '../offline/accountGeneration';
import { getActiveServerConfigId } from '../services/storage';
import { serverOnScreen } from './serverOnScreen';
import { preferencesQueryKey } from './queryKeys';
import {
  rememberPreferences,
  updatePreferences,
} from '../services/api/preferencesApi';

export type PowerThresholdField =
  'running_critical_power_watts' | 'cycling_ftp_watts';

interface Options {
  field: PowerThresholdField;
  failureMessage: string;
  onSaved: () => void;
}

/** Saves or clears one of the person's own threshold powers. */
export function useSavePowerThreshold({
  field,
  failureMessage,
  onSaved,
}: Options) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (watts: number | null) => {
      // The account the save belongs to, taken before the request goes out.
      const generation = accountGeneration();
      const serverConfig = serverOnScreen(client);
      const serverConfigId =
        serverConfig?.id ?? (await getActiveServerConfigId().catch(() => null));
      // The request goes to the server it was started for, and not at all if
      // the account changed while the id was being read.
      if (accountGeneration() !== generation) {
        throw new Error('Account changed before the save was sent');
      }
      const data = { [field]: watts };
      const saved = serverConfig
        ? await updatePreferences(data, serverConfig)
        : await updatePreferences(data);
      return { saved, generation, serverConfigId };
    },
    onSuccess: async ({ saved, generation, serverConfigId }) => {
      // Another account took over while the save was out: its answer is not
      // this account's to cache.
      if (accountGeneration() !== generation) return;
      onSaved();
      // The server's answer is the source of truth: keep it in the cache and
      // the saved copy rather than refetching, which offline could bring back
      // an older snapshot and recompute the zones from it.
      await client.cancelQueries({ queryKey: preferencesQueryKey });
      // The account can change while the cancel is awaited.
      if (accountGeneration() !== generation) return;
      client.setQueryData(preferencesQueryKey, saved);
      if (saved) await rememberPreferences(saved, serverConfigId, generation);
    },
    onError: () => Toast.show({ type: 'error', text1: failureMessage }),
  });
}
