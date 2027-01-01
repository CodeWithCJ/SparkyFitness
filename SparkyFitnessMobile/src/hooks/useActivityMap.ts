import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  activityMapStreetBuilder,
  hideLineEnds,
  type ActivityMapStreet,
  type MapPoint,
} from '@workspace/shared';
import { fetchActivityMap } from '../services/api/activityMapApi';
import { subscribeAccountChanged } from '../offline/events';
import { ApiError } from '../services/api/errors';
import { activityMapQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/** How soon to look again while the server is still adding old activities. */
const PENDING_REFETCH_MS = 10_000;
/** Longest the map is worked on before the screen gets a turn. */
const SLICE_MS = 12;
const NO_STREETS: ActivityMapStreet[] = [];

/** The person's own activity map. */
export function useActivityMap() {
  const query = useQuery({
    queryKey: activityMapQueryKey,
    queryFn: ({ signal }) => fetchActivityMap(signal),
    refetchInterval: ({ state }) =>
      (state.data?.pendingCount ?? 0) > 0 ? PENDING_REFETCH_MS : false,
  });
  const { refetch } = query;
  // A map left open would keep the previous account's routes after a new
  // sign-in, so look again when the account changes.
  useEffect(() => subscribeAccountChanged(() => void refetch()), [refetch]);
  useRefetchOnFocus(refetch, true);
  return {
    ...query,
    serverTooOld:
      query.error instanceof ApiError && query.error.statusCode === 404,
  };
}

interface StreetOptions {
  /** Activities from this day on (YYYY-MM-DD) are recent; null for none. */
  recentFrom: string | null;
  hideHome: boolean;
  /** Names what is shown: lines worked out for another view are not drawn. */
  view: string;
}

/**
 * The streets of the activities, each drawn once. A long history takes a phone
 * a second or two, so it is worked out in short slices that leave the screen
 * usable. After a change of view nothing is drawn until the new lines are
 * ready, so Hide my home never leaves the old ones up for a screenshot.
 */
export function useActivityMapStreets(
  activities: readonly { entry_date: string; route: MapPoint[][] }[],
  { recentFrom, hideHome, view }: StreetOptions
): { streets: ActivityMapStreet[]; isBuilding: boolean } {
  const [built, setBuilt] = useState<{
    view: string;
    activities: typeof activities;
    streets: ActivityMapStreet[];
  } | null>(null);

  useEffect(() => {
    const builder = activityMapStreetBuilder();
    let next = 0;
    let timer: ReturnType<typeof setTimeout>;
    const work = () => {
      const until = Date.now() + SLICE_MS;
      while (next < activities.length && Date.now() < until) {
        const { entry_date, route } = activities[next];
        builder.add({
          route: hideHome ? hideLineEnds(route) : route,
          recent: recentFrom !== null && entry_date >= recentFrom,
        });
        next += 1;
      }
      if (next < activities.length) {
        timer = setTimeout(work, 0);
      } else {
        setBuilt({ view, activities, streets: builder.streets() });
      }
    };
    timer = setTimeout(work, 0);
    return () => clearTimeout(timer);
  }, [activities, recentFrom, hideHome, view]);

  return {
    streets: built?.view === view ? built.streets : NO_STREETS,
    isBuilding: built?.view !== view || built.activities !== activities,
  };
}
