import { useMemo } from 'react';
import {
  buildRacePacePlan,
  type Race,
  type RacePacePlan,
} from '@workspace/shared';
import { useRoute } from '../services/routeService';
import { METERS_PER_KM, METERS_PER_MILE } from '../utils/gpsRecording';

/**
 * A race's pacing plan in the person's distance unit, following the hills of
 * its course once that has loaded. `courseMissing` is true while a chosen
 * course is not there (loading, or offline and never opened): the plan is then
 * a flat one, so a race can always be started.
 */
export function useRacePlan(
  race: Race | null,
  unit: 'km' | 'miles'
): { plan: RacePacePlan | null; courseMissing: boolean } {
  const routeId = race?.pacing_route_id ?? '';
  const { route } = useRoute(routeId);
  const points = route?.points;
  const plan = useMemo(
    () =>
      buildRacePacePlan({
        distanceMeters: race?.distance_km ? race.distance_km * 1000 : null,
        goalSeconds: race?.goal_seconds,
        splitMeters: unit === 'miles' ? METERS_PER_MILE : METERS_PER_KM,
        strategy: race?.pacing_strategy,
        course: points,
      }),
    [race?.distance_km, race?.goal_seconds, race?.pacing_strategy, points, unit]
  );
  return { plan, courseMissing: routeId !== '' && !points };
}
