import { api } from '@/api/api';
import type { ActivityMapItem, ActivityMapResponse } from '@workspace/shared';

interface ActivityMapData {
  /** Newest first. */
  activities: ActivityMapItem[];
  /** Older activities the server has not added yet. */
  pendingCount: number;
}

/**
 * Every activity on the person's map, read page by page. Owner-only on the
 * server.
 */
export const fetchActivityMap = async (): Promise<ActivityMapData> => {
  const activities: ActivityMapItem[] = [];
  let pendingCount = 0;
  let cursor: string | null = null;
  do {
    const page: ActivityMapResponse = await api.get('/v2/activity-map', {
      params: cursor ? { cursor } : {},
      suppressErrorToast: true,
    });
    if (!cursor) pendingCount = page.pending_count;
    activities.push(...page.activities);
    cursor = page.next_cursor;
  } while (cursor);
  return { activities, pendingCount };
};
