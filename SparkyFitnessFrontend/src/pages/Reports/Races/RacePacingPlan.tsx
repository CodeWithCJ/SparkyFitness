import { useTranslation } from 'react-i18next';
import {
  buildRacePacePlan,
  formatRaceTime,
  raceCourseFits,
  racePaceSplits,
  type Race,
  type RacePacingStrategy,
} from '@workspace/shared';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useRaceMutations } from '@/hooks/Reports/useRaces';
import { useSavedRoute, useSavedRoutes } from '@/hooks/Reports/useSavedRoutes';
import { useRaceFormat } from './useRaceFormat';

const FLAT = 'flat';

/** A coming race's pacing plan: how to run it, and the time at each split. */
export const RacePacingPlan = ({ race }: { race: Race }) => {
  const { t } = useTranslation();
  const format = useRaceFormat();
  const { update } = useRaceMutations();
  const { data: routes = [] } = useSavedRoutes();
  const routeId = race.pacing_route_id ?? null;
  const { data: course } = useSavedRoute(routeId);
  const plan = buildRacePacePlan({
    distanceMeters: race.distance_km && race.distance_km * 1000,
    goalSeconds: race.goal_seconds,
    splitMeters: format.perUnit * 1000,
    strategy: race.pacing_strategy,
    course: course?.points,
  });

  const title = (
    <h3 className="text-sm font-semibold">
      {t('races.pacing.title', 'Pacing plan')}
    </h3>
  );
  if (!plan) {
    return (
      <div className="rounded-md border p-3 text-sm">
        {title}
        <p className="mt-1 text-muted-foreground">
          {race.goal_seconds && race.distance_km
            ? t(
                'races.pacing.badGoal',
                'This goal time and distance do not make a running pace. Check both.'
              )
            : t(
                'races.pacing.needsGoal',
                'Add a distance and a goal time to get a time for every split.'
              )}
        </p>
      </div>
    );
  }

  const courses = routes.filter(
    (route) =>
      route.id === routeId ||
      raceCourseFits(route.distanceM, plan.distanceMeters)
  );
  const note =
    routeId && !course
      ? t(
          'races.pacing.courseMissing',
          'The course has not loaded, so this plan is for a flat race.'
        )
      : {
          none: null,
          used: t(
            'races.pacing.hills',
            'Slower uphill and faster downhill, following the course. A guide, not a rule.'
          ),
          no_elevation: t(
            'races.pacing.noElevation',
            'This course has no heights, so the plan is for a flat race.'
          ),
          distance_mismatch: t(
            'races.pacing.mismatch',
            'This course is not the length of the race, so the plan is for a flat race.'
          ),
        }[plan.course];

  return (
    <div className="space-y-3 rounded-md border p-3">
      {title}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="race-pacing-strategy">
            {t('races.pacing.strategy', 'Strategy')}
          </Label>
          <Select
            value={race.pacing_strategy ?? 'even'}
            onValueChange={(value) =>
              update.mutate({
                id: race.id,
                body: { pacing_strategy: value as RacePacingStrategy },
              })
            }
          >
            <SelectTrigger id="race-pacing-strategy">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="even">
                {t('races.pacing.even', 'Even effort')}
              </SelectItem>
              <SelectItem value="faster_finish">
                {t('races.pacing.fasterFinish', 'Faster finish')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        {courses.length > 0 ? (
          <div className="space-y-1">
            <Label htmlFor="race-pacing-course">
              {t('races.pacing.course', 'Course')}
            </Label>
            <Select
              value={routeId ?? FLAT}
              onValueChange={(value) =>
                update.mutate({
                  id: race.id,
                  body: { pacing_route_id: value === FLAT ? null : value },
                })
              }
            >
              <SelectTrigger id="race-pacing-course">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={FLAT}>
                  {t('races.pacing.flat', 'Flat')}
                </SelectItem>
                {courses.map((route) => (
                  <SelectItem key={route.id} value={route.id}>
                    {route.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <p className="self-end text-xs text-muted-foreground">
            {t(
              'races.pacing.noCourse',
              'For hills, save the course as a route in the mobile app.'
            )}
          </p>
        )}
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{format.unit}</TableHead>
            <TableHead className="text-right">
              {t('races.detail.pace', 'Pace')}
            </TableHead>
            <TableHead className="text-right">
              {t('races.pacing.clock', 'Race time')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {racePaceSplits(plan).map((split) => (
            <TableRow key={split.endMeters}>
              <TableCell className="py-1.5">
                {Math.round(split.endMeters / format.perUnit / 10) / 100}
              </TableCell>
              <TableCell className="py-1.5 text-right">
                {format.pace(split.secondsPerKm)}
              </TableCell>
              <TableCell className="py-1.5 text-right font-medium">
                {formatRaceTime(split.totalSeconds)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">
        {t(
          'races.pacing.inApp',
          'Record the race in the mobile app to see how far ahead or behind you are.'
        )}
      </p>
    </div>
  );
};
