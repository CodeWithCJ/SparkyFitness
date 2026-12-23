import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import type { ChoiceFeatureKey } from '@workspace/shared';
import {
  fetchFeatureChoices,
  updateFeatureChoices,
} from '../services/api/featureChoicesApi';
import { addLog } from '../services/LogService';
import type { ServerConfig } from '../services/storage';
import { featureChoicesQueryKey } from './queryKeys';
import { CACHE_COLLECTIONS, SINGLE_DOCUMENT_KEY } from '../offline/collections';
import { keptRead } from '../offline/wellnessReads';
import { accountGeneration } from '../offline/accountGeneration';
import { putCacheRows } from '../offline/cacheStore';
import {
  featureChoiceWrites,
  inFeatureChoiceOrder,
  noteFeatureChoiceWrite,
  writeUnlessChanged,
} from '../offline/featureChoiceWrites';
import { getOfflineDb } from '../offline/db';
import { startedOn } from './queryOwner';
import { serverOnScreen } from './serverOnScreen';

/** Keeps a saved change for the next start without a connection. */
async function saveFeatureChoices(
  value: unknown,
  serverConfigId: string
): Promise<void> {
  noteFeatureChoiceWrite();
  const account = accountGeneration();
  try {
    const db = await getOfflineDb();
    await inFeatureChoiceOrder(async () => {
      if (accountGeneration() !== account) return;
      await putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.featureChoices, [
        { key: SINGLE_DOCUMENT_KEY, payload: { value } },
      ]);
    });
  } catch (error) {
    addLog(`Feature choices not saved on the phone: ${error}`, 'WARNING');
  }
}

/**
 * The person's explicit feature choices (#3487), both platforms; the app
 * reads `mobile`. `data` is undefined while they load or after a failed load,
 * and null when the server is older than Features (it answers 404, and stores
 * nothing): every feature is then at its default, so nothing disappears
 * because of a network error or an old server.
 */
export function useFeatureChoicesQuery() {
  return useQuery({
    queryKey: featureChoicesQueryKey,
    // Saved on the phone, so a feature turned off stays hidden offline.
    queryFn: () => {
      const readUnder = featureChoiceWrites();
      const account = accountGeneration();
      return keptRead(
        CACHE_COLLECTIONS.featureChoices,
        SINGLE_DOCUMENT_KEY,
        fetchFeatureChoices,
        undefined,
        (write) =>
          // The write can wait its turn, and the account change meanwhile.
          writeUnlessChanged(readUnder, async () => {
            if (accountGeneration() === account) await write();
          })
      );
    },
  });
}

/** Whether a choice switch can be used: only once the choices have loaded
 * (a guess could undo one made on another phone), and not on a server older
 * than Features, which cannot store one. */
export type FeatureChoiceState =
  'ready' | 'loading' | 'loadFailed' | 'serverTooOld';

/** One change, bound when the switch is tapped to the account on screen. */
interface ChoiceChange {
  feature: ChoiceFeatureKey;
  on: boolean;
  serverConfig: ServerConfig;
  started: ReturnType<typeof startedOn>;
}

/**
 * Turns one feature on or off in this app. Saves run one at a time, so a
 * quick off and on lands in order; each cancels a read already on its way
 * when the change is made, and one still on its way when it answers (either
 * may answer with the choices from before), then reads them again if it
 * dropped one. A change goes to the account it was
 * made for, never one switched to meanwhile, and an answer that arrives after
 * another account or server took over is dropped. `useAuth` clears the cache
 * on a switch, mutations included, so a save still queued then is not sent.
 */
export function useSetMobileFeatureChoice() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const query = useFeatureChoicesQuery();
  const showSaveFailed = useCallback(
    (error: unknown) => {
      addLog(`Failed to save a feature choice: ${error}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('featureSettings.saveFailed', {
          defaultValue: 'Could not save this setting. Please try again.',
        }),
      });
    },
    [t]
  );
  const { mutate, isPending } = useMutation({
    scope: { id: 'feature-choices' },
    mutationFn: ({ feature, on, serverConfig }: ChoiceChange) =>
      updateFeatureChoices({ mobile: { [feature]: on } }, serverConfig),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: featureChoicesQueryKey });
    },
    onSuccess: (data, change) => {
      if (!change.started.isCurrent()) return;
      // A read started while the change was being sent may answer with the
      // choices from before it, and would replace these: it is dropped. The
      // server may also have answered it after the change, with something
      // newer (made on another phone meanwhile), so the choices are read
      // again; that read starts after the change was saved.
      const dropsARead =
        queryClient.isFetching({ queryKey: featureChoicesQueryKey }) > 0;
      void queryClient.cancelQueries({ queryKey: featureChoicesQueryKey });
      queryClient.setQueryData(featureChoicesQueryKey, data);
      void saveFeatureChoices(data, change.serverConfig.id);
      if (dropsARead) {
        void queryClient.invalidateQueries({
          queryKey: featureChoicesQueryKey,
        });
      }
    },
    onError: showSaveFailed,
  });

  const state: FeatureChoiceState =
    query.data === null
      ? 'serverTooOld'
      : query.data !== undefined
        ? 'ready'
        : query.isError
          ? 'loadFailed'
          : 'loading';
  const setFeatureOn = useCallback(
    (feature: ChoiceFeatureKey, on: boolean) => {
      if (state !== 'ready') return;
      const serverConfig = serverOnScreen(queryClient);
      if (!serverConfig) {
        showSaveFailed('no active server');
        return;
      }
      mutate({
        feature,
        on,
        serverConfig,
        started: startedOn(queryClient, featureChoicesQueryKey),
      });
    },
    [state, mutate, queryClient, showSaveFailed]
  );
  const { refetch } = query;
  const reload = useCallback(() => {
    void refetch();
  }, [refetch]);

  return { state, isPending, setFeatureOn, reload };
}
