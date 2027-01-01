/**
 * Keeps the health log screens in step with the upload queue (#4263): a log
 * queued, cancelled or uploaded changes what they should show.
 */
import type { QueryClient } from '@tanstack/react-query';
import { invalidateMedicationEntryCaches } from '../hooks/invalidateMedicationEntryCaches';
import {
  bowelTrackingQueryKeyRoot,
  customMeasurementsRootQueryKey,
  journalRootQueryKey,
  moodEntriesRootQueryKey,
  symptomEntriesRootQueryKey,
  symptomFreeDaysRootQueryKey,
  symptomOngoingQueryKey,
} from '../hooks/queryKeys';
import { subscribeOutboxChanged } from './events';
import { WELLNESS_KINDS, waitingRows } from './wellnessQueue';

async function signature(): Promise<string> {
  const rows = await waitingRows(...WELLNESS_KINDS);
  return rows.map((row) => `${row.id}:${row.updatedAt}`).join(',');
}

function refresh(queryClient: QueryClient): void {
  invalidateMedicationEntryCaches(queryClient);
  for (const queryKey of [
    ['measurements'],
    customMeasurementsRootQueryKey,
    moodEntriesRootQueryKey,
    journalRootQueryKey,
    bowelTrackingQueryKeyRoot,
    symptomEntriesRootQueryKey,
    symptomOngoingQueryKey,
    symptomFreeDaysRootQueryKey,
    ['symptoms', 'entry'],
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

/** Only health log changes refetch; a queued meal or workout does not. */
export function watchWellnessUploads(queryClient: QueryClient): () => void {
  let last = '';
  return subscribeOutboxChanged(() => {
    void signature().then((next) => {
      if (next === last) return;
      last = next;
      refresh(queryClient);
    });
  });
}
