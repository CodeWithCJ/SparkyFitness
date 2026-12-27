import { queryClient } from '../hooks/queryClient';
import { invalidateMedicationEntryCaches } from '../hooks/invalidateMedicationEntryCaches';
import { addLog } from './LogService';
import {
  enqueuePendingAction,
  retryPendingMedicationActions,
} from './medicationNotificationHandler';
import {
  acknowledgeWidgetDoseResults,
  readWidgetDoseResults,
} from './trackerWidgetStorage';

let applying: Promise<void> | null = null;

/**
 * Catches the app up with what the medication widget did: refreshes the dose
 * queries, and puts a dose the widget could not log on the same retry queue the
 * reminder buttons use, which matches it to its slot before writing. A result is
 * acknowledged only once it has been stored.
 */
export function applyWidgetDoseResults(): Promise<void> {
  applying ??= applyOnce()
    .catch((error: unknown) => {
      addLog(
        `[WidgetDoses] Failed to apply widget results: ${String(error)}`,
        'WARNING'
      );
    })
    .finally(() => {
      applying = null;
    });
  return applying;
}

async function applyOnce(): Promise<void> {
  const results = await readWidgetDoseResults();
  if (results.length === 0) return;
  const done: string[] = [];
  let queued = false;
  for (const result of results) {
    if (!result.logged) {
      const stored = await enqueuePendingAction({
        key: null,
        notificationId: 'widget',
        status: 'taken',
        doses: [
          {
            medicationId: result.medicationId,
            scheduleId: result.scheduleId,
          },
        ],
        entryDate: result.entryDate,
        userId: result.userId,
        serverId: result.serverId,
        takenAt: result.takenAt,
      });
      if (!stored) continue;
      queued = true;
    }
    done.push(result.id);
  }
  await acknowledgeWidgetDoseResults(done);
  invalidateMedicationEntryCaches(queryClient);
  if (queued) await retryPendingMedicationActions();
}
