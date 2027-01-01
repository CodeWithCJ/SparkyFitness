import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addDays,
  BREAK_CHECK_DAYS,
  MAX_BREAK_BACKDATE_DAYS,
  timeOffRaceCost,
  type RunProgramResponse,
  type TrainingBreak,
  type TrainingBreakActivity,
  type TrainingBreakReason,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useTrainingBreakMutation } from '@/hooks/Exercises/useTrainingBreaks';
import { formatDayLabel } from '@/utils/runPrograms';
import { reasonLabel } from './timeOffText';

const REASONS: readonly TrainingBreakReason[] = ['sick', 'away', 'break'];
const ACTIVITIES: readonly TrainingBreakActivity[] = ['none', 'easy'];

interface TimeOffDialogProps {
  onClose: () => void;
  today: string;
  /** Time off to change; left out to start new time off. */
  current?: TrainingBreak;
  /** The first day off to start from, e.g. the day after the last workout. */
  startDay?: string;
  program: RunProgramResponse | null;
  /** Workouts already sent to Garmin stay on its calendar. */
  garminSent: boolean;
}

/** Asks why, from when until when, and what happens meanwhile. */
const TimeOffDialog = ({
  onClose,
  today,
  current,
  startDay,
  program,
  garminSent,
}: TimeOffDialogProps) => {
  const { t } = useTranslation();
  const locale = t('i18n.locale', 'en-US');
  const save = useTrainingBreakMutation();
  const [reason, setReason] = useState<TrainingBreakReason>(
    current?.reason ?? 'break'
  );
  const [from, setFrom] = useState(current?.start_date ?? startDay ?? today);
  const [until, setUntil] = useState(
    current?.end_date ?? (current ? today : addDays(today, 6))
  );
  const [notSure, setNotSure] = useState(
    current ? current.end_date === null : false
  );
  const [activity, setActivity] = useState<TrainingBreakActivity>(
    current?.activity ?? 'none'
  );
  const earliest = addDays(today, -MAX_BREAK_BACKDATE_DAYS);
  const minStart =
    current && current.start_date < earliest ? current.start_date : earliest;
  const end = notSure ? null : until;
  const valid =
    from !== '' && from >= minStart && (end === null || end >= from);

  // What the time off does to the program, before it is saved.
  const running =
    program && program.enabled && program.next_index < program.workouts.length;
  const cost =
    valid && running
      ? timeOffRaceCost({
          total: program.workouts.length,
          next: program.next_index,
          schedule: {
            runDays: program.run_days,
            startDay: program.start_date,
            endDay: program.end_date,
            pauses: (program.pauses ?? []).filter(
              (pause) => pause.start !== current?.start_date
            ),
          },
          today,
          doneToday: program.last_done_date === today,
          pause: { start: from, end },
        })
      : null;
  const day = (value: string) => formatDayLabel(value, locale, 'long');

  const submit = () => {
    const body = {
      reason,
      start_date: from,
      end_date: end,
      activity: reason === 'sick' ? ('none' as const) : activity,
    };
    save.mutate(
      current
        ? { type: 'update', id: current.id, body }
        : { type: 'start', body },
      { onSuccess: onClose }
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {current
              ? t('timeOff.dialog.changeTitle', 'Change time off')
              : t('timeOff.dialog.title', 'Take time off')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'timeOff.dialog.intro',
              'Training waits for you and your streak is kept. Food, water and medication carry on as usual.'
            )}
          </DialogDescription>
        </DialogHeader>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">
            {t('timeOff.dialog.why', 'Why')}
          </legend>
          <div className="flex flex-wrap gap-2">
            {REASONS.map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={reason === value ? 'default' : 'outline'}
                aria-pressed={reason === value}
                onClick={() => setReason(value)}
              >
                {reasonLabel(t, value)}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {t(
              'timeOff.dialog.private',
              'Only you see the reason. People you share with see the days off.'
            )}
          </p>
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="time-off-from">
              {t('timeOff.dialog.from', 'First day off')}
            </Label>
            <Input
              id="time-off-from"
              type="date"
              min={minStart}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="time-off-until">
              {t('timeOff.dialog.until', 'Last day off')}
            </Label>
            <Input
              id="time-off-until"
              type="date"
              min={from || undefined}
              disabled={notSure}
              value={notSure ? '' : until}
              onChange={(e) => setUntil(e.target.value)}
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            id="time-off-not-sure"
            checked={notSure}
            onCheckedChange={setNotSure}
          />
          <Label htmlFor="time-off-not-sure" className="font-normal">
            {t('timeOff.dialog.notSure', {
              count: BREAK_CHECK_DAYS,
              defaultValue: 'Not sure yet. Ask me again every {{count}} days.',
            })}
          </Label>
        </div>

        {reason === 'sick' ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'timeOff.dialog.sickRest',
              'Rest while you are sick. No training is offered until you say you feel better.'
            )}
          </p>
        ) : (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              {t('timeOff.dialog.during', 'During it')}
            </legend>
            <div className="flex flex-wrap gap-2">
              {ACTIVITIES.map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={activity === value ? 'default' : 'outline'}
                  aria-pressed={activity === value}
                  onClick={() => setActivity(value)}
                >
                  {value === 'none'
                    ? t('timeOff.dialog.nothing', 'Nothing')
                    : t('timeOff.dialog.easy', 'Easy only')}
                </Button>
              ))}
            </div>
          </fieldset>
        )}

        {cost ? (
          <div
            className="space-y-1 rounded-md bg-muted/50 p-3 text-sm"
            data-testid="time-off-cost"
          >
            {cost.finishAfter && cost.finishBefore ? (
              <p>
                {t(
                  'timeOff.dialog.finishMoves',
                  'Your program stays where it is. It would finish on {{after}} instead of {{before}}.',
                  {
                    after: day(cost.finishAfter),
                    before: day(cost.finishBefore),
                  }
                )}
              </p>
            ) : (
              <p>
                {t(
                  'timeOff.dialog.placeKept',
                  'Your program stays where it is until you are back.'
                )}
              </p>
            )}
            {cost.raceInside ? (
              <p>
                {t(
                  'timeOff.dialog.raceInside',
                  'Your goal date falls inside this time off, and it does not move.'
                )}
              </p>
            ) : cost.pushedPastRace ? (
              <p>
                {t(
                  'timeOff.dialog.pastRace',
                  'Your goal date does not move, so the last workouts no longer fit before it. The program page shows your options.'
                )}
              </p>
            ) : null}
          </div>
        ) : null}
        {running && garminSent ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'timeOff.dialog.garmin',
              'Workouts already sent to Garmin stay on its calendar.'
            )}
          </p>
        ) : null}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={submit}>
            {current
              ? t('timeOff.dialog.save', 'Save')
              : t('timeOff.dialog.start', 'Take time off')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default TimeOffDialog;
