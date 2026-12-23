import { discardWaitingWatchRun } from '../services/watchRunQueue';
import { discardQueuedRun, queueRunDelete } from './runHandOver';

/**
 * Removes a run that has not finished uploading, whichever queue holds it: one
 * the phone recorded (the upload queue) or one the watch recorded alone (the
 * watch run queue). A run an attempt may have put on the server is removed
 * there as well, through a queued delete. False when no such run is waiting.
 */
export async function discardWaitingRun(entryId: string): Promise<boolean> {
  // A phone run's removal is queued by the step that drops it, under the id
  // the server gave the entry. Queuing it again here would rewrite that row
  // with the phone's id.
  const phone = await discardQueuedRun(entryId);
  if (phone.outcome !== 'none') return true;
  const watch = await discardWaitingWatchRun(entryId);
  if (watch.outcome === 'none') return false;
  if (watch.outcome === 'on_server') {
    return queueRunDelete(entryId, watch.entryDate, watch.serverEntryId);
  }
  return true;
}
