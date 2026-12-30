import type { ActivityMapItem, ActivityMapResponse } from '@workspace/shared';
import { apiFetch } from './apiClient';

interface ActivityMapData {
  /** Newest first. */
  activities: ActivityMapItem[];
  /** Older activities the server has not added yet. */
  pendingCount: number;
}

/**
 * Every activity on the person's map, read page by page. The server gives it
 * to nobody but them, and it is never written to the offline cache: together
 * the lines show where they live.
 */
export async function fetchActivityMap(): Promise<ActivityMapData> {
  const activities: ActivityMapItem[] = [];
  let pendingCount = 0;
  let cursor: string | null = null;
  do {
    const query: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const page: ActivityMapResponse = await apiFetch<ActivityMapResponse>({
      endpoint: `/api/v2/activity-map${query}`,
      serviceName: 'Activity Map API',
      operation: 'fetch the activity map',
    });
    if (!cursor) pendingCount = page.pending_count;
    activities.push(...page.activities);
    cursor = page.next_cursor;
  } while (cursor);
  return { activities, pendingCount };
}
