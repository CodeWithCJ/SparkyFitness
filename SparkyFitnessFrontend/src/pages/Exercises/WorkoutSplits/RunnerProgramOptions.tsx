import { useTranslation } from 'react-i18next';
import { runnerDaysNote } from '@workspace/shared';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useRunnerSchedule } from '@/hooks/Exercises/useRunnerStrength';
import { formatDayLabel } from '@/utils/runPrograms';
import { runnerDaysText, runnerPhaseTexts } from '@/utils/workoutSplits';
import PlanTrainingDays from '../PlanTrainingDays';

interface RunnerProgramOptionsProps {
  /** Null until the person picks days, so the suggested ones are shown. */
  days: number[] | null;
  onDays: (days: number[]) => void;
  newToLifting: boolean;
  onNewToLifting: (value: boolean) => void;
}

/** A runner's program: days beside the runs, jumps, and the dates it covers. */
const RunnerProgramOptions = ({
  days,
  onDays,
  newToLifting,
  onNewToLifting,
}: RunnerProgramOptionsProps) => {
  const { t } = useTranslation();
  const locale = t('i18n.locale', 'en-US');
  const { data: schedule, isError } = useRunnerSchedule();
  const dayText = (day: string) => formatDayLabel(day, locale);
  const phaseText = runnerPhaseTexts(t);
  const note = schedule
    ? runnerDaysText(t, runnerDaysNote(schedule))
    : isError
      ? t(
          'workoutSplits.runner.daysUnknown',
          'Your runs could not be checked. Leave the days empty to have them picked when you add the program.'
        )
      : null;

  return (
    <>
      <div className="space-y-1">
        <PlanTrainingDays
          days={days ?? schedule?.trainingDays ?? []}
          onChange={onDays}
        />
        {days === null && note ? (
          <p className="text-xs text-muted-foreground">{note}</p>
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-3">
        <div>
          <Label htmlFor="workout-split-new-to-lifting">
            {t('workoutSplits.runner.newToLifting', 'I am new to lifting')}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              'workoutSplits.runner.newToLiftingHint',
              'Leaves out jumps for the first three weeks.'
            )}
          </p>
        </div>
        <Switch
          id="workout-split-new-to-lifting"
          checked={newToLifting}
          onCheckedChange={onNewToLifting}
        />
      </div>
      {schedule ? (
        <div className="space-y-1 text-sm" data-testid="runner-schedule">
          <p className="font-medium">
            {t('workoutSplits.runner.schedule', 'How it runs')}
          </p>
          <ul className="space-y-1">
            {schedule.phases.map(({ kind, start, end }) => (
              <li key={kind}>
                {end
                  ? t(
                      'workoutSplits.runner.range',
                      '{{phase}}: {{start}} to {{end}}',
                      {
                        phase: phaseText[kind].name,
                        start: dayText(start),
                        end: dayText(end),
                      }
                    )
                  : t(
                      'workoutSplits.runner.from',
                      '{{phase}}: from {{start}}',
                      { phase: phaseText[kind].name, start: dayText(start) }
                    )}
                <span className="block text-xs text-muted-foreground">
                  {phaseText[kind].note}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {schedule.raceDay === null
              ? t(
                  'workoutSplits.runner.raceLater',
                  'If you set or move a race later, add the program again to ease off before it.'
                )
              : schedule.afterRace
                ? t(
                    'workoutSplits.runner.afterRace',
                    'Your race on {{date}} is within three weeks, so the program starts after it.',
                    { date: dayText(schedule.raceDay) }
                  )
                : t(
                    'workoutSplits.runner.raceWeek',
                    'No strength in race week. Your race is on {{date}}.',
                    { date: dayText(schedule.raceDay) }
                  )}
          </p>
        </div>
      ) : null}
    </>
  );
};

export default RunnerProgramOptions;
