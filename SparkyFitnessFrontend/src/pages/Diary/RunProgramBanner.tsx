import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarDays, Watch } from 'lucide-react';
import { planMinutes, programRunForDate, todayInZone } from '@workspace/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useHiddenWebTabs } from '@/hooks/Settings/useHiddenWebTabs';
import {
  useGarminLinked,
  usePushRunWeekToGarminMutation,
  usePushRunWorkoutToGarminMutation,
} from '@/hooks/Integrations/useGarminWorkoutPush';
import { useGarminProgramSentThrough } from '@/hooks/Integrations/useGarminProgramSent';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  useCompleteRunProgramWorkoutMutation,
  useRunProgram,
} from '@/hooks/Exercises/useRunProgram';
import {
  customWorkoutTitle,
  programTitle,
  workoutTitle,
} from '@/utils/runPrograms';

interface RunProgramBannerProps {
  /** The day the Diary is showing, YYYY-MM-DD. */
  date: string;
}

/**
 * The Diary's row for the training program's workout, in the style of a
 * scheduled workout plan: on a run day (or any day, when no days are chosen)
 * it offers the workout, and on days still to come it shows what is
 * scheduled. Nothing when the program is off, finished, or not due that day.
 */
const RunProgramBanner = ({ date }: RunProgramBannerProps) => {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const { hidden: hiddenWebTabs } = useHiddenWebTabs();
  const { timezone } = usePreferences();
  const { program, status, enabled, schedule, doneDay } =
    useRunProgram(!isActingOnBehalf);
  const complete = useCompleteRunProgramWorkoutMutation();
  const garminLinked = useGarminLinked(!isActingOnBehalf);
  const pushToGarmin = usePushRunWorkoutToGarminMutation();
  const pushWeekToGarmin = usePushRunWeekToGarminMutation();
  const sentThrough = useGarminProgramSentThrough();
  const today = todayInZone(timezone);

  if (isActingOnBehalf || !program || !status || !enabled) return null;
  const run = programRunForDate({
    enabled,
    total: status.total,
    next: status.done,
    schedule: {
      runDays: schedule.days,
      startDay: schedule.startDay,
      endDay: schedule.endDay,
      pauses: schedule.pauses,
    },
    doneDay,
    today,
    date,
  });
  const workout = run ? status.program.workouts[run.index] : null;
  if (!run || !workout) return null;

  const isToday = date === today;
  // The whole program was already sent, so it is on Garmin's calendar.
  const alreadySent = sentThrough !== null && today <= sentThrough;
  // The server sends the program's next workout, so only offer it for that one.
  // Rides are never sent to Garmin.
  const offerSend =
    status.program.activity !== 'ride' &&
    isToday &&
    garminLinked &&
    !alreadySent &&
    run.index === status.done;
  // A week needs run days; without them the server would send only today's.
  const offerWeek = offerSend && schedule.days.length > 0;
  const minutes = planMinutes(workout.plan);
  const title = status.program.custom
    ? customWorkoutTitle(t, workout)
    : workoutTitle(t, status.program, workout);

  return (
    <div
      className="mb-3 flex flex-col justify-between gap-3 rounded-lg border bg-muted/40 p-3.5 sm:flex-row sm:items-center"
      data-testid="run-program-banner"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="gap-1 text-xs font-semibold">
            <CalendarDays className="h-3 w-3 text-primary" />
            {run.kind === 'upNext'
              ? t('trainingPrograms.banner.upNext', 'Up next')
              : isToday
                ? t('trainingPrograms.banner.scheduledToday', 'Scheduled Today')
                : t('trainingPrograms.banner.scheduled', 'Scheduled')}
          </Badge>
          <span className="text-sm font-semibold">
            {t('trainingPrograms.banner.title', '{{title}} · {{minutes}} min', {
              title,
              minutes,
            })}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {t('trainingPrograms.banner.program', 'Training program: {{name}}', {
            name: programTitle(t, status.program),
          })}
          {/* The program page sits under Exercises; no link once it is hidden. */}
          {!hiddenWebTabs.has('exercises') && (
            <>
              {' '}
              <Link
                to="/exercises/training-programs"
                className="underline underline-offset-2"
              >
                {t('trainingPrograms.banner.open', 'Open program')}
              </Link>
            </>
          )}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {offerSend ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pushToGarmin.isPending || complete.isPending}
            onClick={() => pushToGarmin.mutate({ date: today })}
          >
            <Watch className="mr-1.5 h-3.5 w-3.5" />
            {t('trainingPrograms.banner.sendToGarmin', 'Send to Garmin')}
          </Button>
        ) : null}
        {offerSend ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pushToGarmin.isPending || complete.isPending}
            title={t(
              'trainingPrograms.banner.sendTreadmillHint',
              'Leaves pace targets off and keeps heart-rate targets. Indoors the watch estimates pace from its accelerometer, which is rough until it has calibrated on a few outdoor runs, and less accurate if you hold the handrails.'
            )}
            onClick={() => pushToGarmin.mutate({ date: today, indoor: true })}
          >
            {t(
              'trainingPrograms.banner.sendTreadmill',
              'Send indoor run to Garmin'
            )}
          </Button>
        ) : null}
        {offerWeek ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pushWeekToGarmin.isPending || complete.isPending}
            title={t(
              'trainingPrograms.banner.sendWeekHint',
              'Puts the workouts your program schedules in the next 7 days on your Garmin calendar. Sending again replaces them instead of adding copies.'
            )}
            onClick={() => pushWeekToGarmin.mutate(false)}
          >
            {t('trainingPrograms.banner.sendWeek', 'Send week to Garmin')}
          </Button>
        ) : null}
        {isToday &&
        garminLinked &&
        alreadySent &&
        status.program.activity !== 'ride' ? (
          <p
            className="self-center text-xs text-muted-foreground"
            data-testid="run-program-already-sent"
          >
            {t(
              'trainingPrograms.banner.alreadySent',
              'This program is already on your Garmin calendar.'
            )}
          </p>
        ) : null}
        {isToday ? (
          <Button
            size="sm"
            variant="outline"
            disabled={
              complete.isPending ||
              pushToGarmin.isPending ||
              pushWeekToGarmin.isPending
            }
            onClick={() =>
              complete.mutate({
                index: run.index,
                program_id: program.program_id,
                day: today,
              })
            }
          >
            {t('trainingPrograms.banner.markDone', 'Mark as done')}
          </Button>
        ) : null}
      </div>
    </div>
  );
};

export default RunProgramBanner;
