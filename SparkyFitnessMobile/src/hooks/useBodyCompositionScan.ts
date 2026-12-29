import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ImportBodyCompositionBody } from '@workspace/shared';
import {
  importBodyComposition,
  scanBodyComposition,
} from '../services/api/bodyCompositionApi';
import { ApiError } from '../services/api/errors';
import type { ServerConfig } from '../services/storage';
import { addLog } from '../services/LogService';
import {
  customCategoriesQueryKey,
  goalWeightPlanQueryKey,
  latestManualCustomEntriesRootQueryKey,
  latestMeasurementsOnOrBeforeRootQueryKey,
} from './queryKeys';
import { refreshHealthSyncCache } from './refreshHealthSyncCache';

// The error message can quote the sheet, so only the HTTP status is logged.
const failureLog = (what: string, err: Error) =>
  `Failed to ${what}${err instanceof ApiError ? ` (HTTP ${err.statusCode})` : ''}`;

export function useScanBodyComposition() {
  return useMutation({
    mutationFn: ({
      document,
      mimeType,
    }: {
      document: string;
      mimeType: string;
    }) => scanBodyComposition(document, mimeType),
    onError: (err: Error) => {
      addLog(failureLog('scan result sheet', err), 'ERROR');
    },
  });
}

export function useImportBodyComposition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      body,
      serverConfig,
    }: {
      body: ImportBodyCompositionBody;
      serverConfig: ServerConfig;
    }) => importBodyComposition(body, serverConfig),
    // A request with no answer may still have been saved, so refetch either way.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: customCategoriesQueryKey });
      queryClient.invalidateQueries({
        queryKey: latestManualCustomEntriesRootQueryKey,
      });
      queryClient.invalidateQueries({
        queryKey: latestMeasurementsOnOrBeforeRootQueryKey,
      });
      queryClient.invalidateQueries({ queryKey: goalWeightPlanQueryKey });
      refreshHealthSyncCache(queryClient);
    },
    onError: (err: Error) => {
      addLog(failureLog('save result sheet', err), 'ERROR');
    },
  });
}
