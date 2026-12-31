import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Palmtree, Trash2 } from 'lucide-react';
import { addDays, type TrainingBreak } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useRunProgram } from '@/hooks/Exercises/useRunProgram';
import {
  useTrainingBreakMutation,
  useTrainingBreaks,
} from '@/hooks/Exercises/useTrainingBreaks';
import { useGarminProgramSentThrough } from '@/hooks/Integrations/useGarminProgramSent';
import { formatDayLabel } from '@/utils/runPrograms';
import TimeOffDialog from './TimeOffDialog';
import { reasonLabel, returnPlanLines } from './timeOffText';

/** A gap long enough that starting a new plan is a fair choice. */
const NEW_PLAN_AFTER_DAYS = 28;

interface TimeOffCardProps {
  /** `diary`: one quiet line for today. `page`: also past time off. */
  variant: 'diary' | 'page';
  /** Whether to show the button that starts time off. */
  offerStart?: boolean;
}

type DialogState = { current?: TrainingBreak; startDay?: string } | null;

const dismissKey = (userId: string) => `timeOff.askDismissed.${userId}`;
const readDismissed = (userId: string | null): string | null => {
  if (!userId) return null;
  try {
    return localStorage.getItem(dismissKey(userId));
  } catch {
    return null;
  }
};

/**
 * Time off from training, from starting it to the way back. Personal: hidden
 * while acting on behalf of someone else, since the reason can be health data.
 */
const TimeOffCard = ({ variant, offerStart = true }: TimeOffCardProps) => {
  const { t } = useTranslation();
  const locale = t('i18n.locale', 'en-US');
  const { isActingOnBehalf, activeUserId } = useActiveUser();
  const own = !isActingOnBehalf;
  const { data } = useTrainingBreaks(own);
  const { program } = useRunProgram(own);
  const sentThrough = useGarminProgramSentThrough();
  const change = useTrainingBreakMutation();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [dismissed, setDismissed] = useState(() => readDismissed(activeUserId));

  if (!own || !data) return null;
  const { today, status, breaks } = data;
  const current = breaks.find((item) => item.id === status.break_id);
  const day = (value: string) => formatDayLabel(value, locale);
  const busy = change.isPending;
  const running =
    program !== null &&
    program.enabled &&
    program.next_index < program.workouts.length;

  const dismiss = () => {
    if (!data.ask_break_for || !activeUserId) return;
    try {
      localStorage.setItem(dismissKey(activeUserId), data.ask_break_for);
    } catch {
      // Private browsing: the question may come back on the next visit.
    }
    setDismissed(data.ask_break_for);
  };

  const small = { size: 'sm', variant: 'outline', disabled: busy } as const;
  let text: string | null = null;
  let details: string[] = [];
  let actions: React.ReactNode = null;

  if (current && status.phase === 'off') {
    const back = () =>
      change.mutate({ type: 'checkIn', id: current.id, stillOff: false });
    text = status.check_due
      ? t('timeOff.line.stillOff', 'Still taking time off?')
      : current.end_date
        ? t('timeOff.line.until', 'Time off until {{date}}', {
            date: day(current.end_date),
          })
        : t('timeOff.line.since', 'Time off since {{date}}', {
            date: day(current.start_date),
          });
    if (current.activity === 'easy') {
      details = [
        t('timeOff.line.easy', 'Easy training only, when you feel like it.'),
      ];
    }
    actions = (
      <>
        <Button {...small} onClick={back}>
          {t('timeOff.actions.back', "I'm back")}
        </Button>
        {status.check_due ? (
          <Button
            {...small}
            onClick={() =>
              change.mutate({ type: 'checkIn', id: current.id, stillOff: true })
            }
          >
            {t('timeOff.actions.stillOff', 'Still off')}
          </Button>
        ) : (
          <Button {...small} onClick={() => setDialog({ current })}>
            {current.end_date
              ? t('timeOff.actions.extend', 'Extend')
              : t('timeOff.actions.change', 'Change')}
          </Button>
        )}
      </>
    );
  } else if (current && status.phase === 'askBetter') {
    text = t('timeOff.line.better', 'No fever for a day, and feeling better?');
    actions = (
      <>
        <Button
          {...small}
          onClick={() =>
            change.mutate({ type: 'checkIn', id: current.id, stillOff: false })
          }
        >
          {t('timeOff.actions.better', 'Yes, feeling better')}
        </Button>
        <Button
          {...small}
          onClick={() =>
            change.mutate({ type: 'checkIn', id: current.id, stillOff: true })
          }
        >
          {t('timeOff.actions.notYet', 'Not yet')}
        </Button>
      </>
    );
  } else if (current && status.phase === 'choose' && status.plan) {
    text = t('timeOff.line.welcome', 'Welcome back. Take it gently at first?');
    details = returnPlanLines(t, status.plan, running);
    actions = (
      <>
        <Button
          size="sm"
          disabled={busy}
          onClick={() =>
            change.mutate({ type: 'return', id: current.id, choice: 'ease' })
          }
        >
          {t('timeOff.actions.ease', 'Come back gently')}
        </Button>
        <Button
          {...small}
          onClick={() =>
            change.mutate({ type: 'return', id: current.id, choice: 'skip' })
          }
        >
          {t('timeOff.actions.skip', 'Carry on as planned')}
        </Button>
      </>
    );
  } else if (status.phase === 'returning') {
    text = t('timeOff.line.returning', 'Easing back into training');
    if (status.lift_ease) {
      details = [
        t(
          'timeOff.line.liftsUntil',
          'Lighter strength sessions until {{date}}.',
          { date: day(status.lift_ease.until) }
        ),
      ];
    }
  } else if (current && status.phase === 'planned') {
    text = current.end_date
      ? t('timeOff.line.planned', 'Time off planned: {{from}} to {{until}}', {
          from: day(current.start_date),
          until: day(current.end_date),
        })
      : t('timeOff.line.plannedFrom', 'Time off planned from {{from}}', {
          from: day(current.start_date),
        });
    actions = (
      <>
        <Button {...small} onClick={() => setDialog({ current })}>
          {t('timeOff.actions.change', 'Change')}
        </Button>
        <Button
          {...small}
          onClick={() => change.mutate({ type: 'delete', id: current.id })}
        >
          {t('timeOff.actions.cancel', 'Cancel time off')}
        </Button>
      </>
    );
  } else if (data.ask_break_for && data.ask_break_for !== dismissed) {
    const startDay = addDays(data.ask_break_for, 1);
    text = t('timeOff.line.ask', 'Taking a break?');
    actions = (
      <>
        <Button {...small} onClick={() => setDialog({ startDay })}>
          {t('timeOff.actions.take', 'Take time off')}
        </Button>
        <Button {...small} variant="ghost" onClick={dismiss}>
          {t('timeOff.actions.no', 'No')}
        </Button>
      </>
    );
  }

  const past =
    variant === 'page'
      ? breaks
          .filter(
            (item) =>
              item.id !== current?.id &&
              item.end_date !== null &&
              item.end_date < today
          )
          .slice(-5)
          .reverse()
      : [];
  // Time off that has not started yet, other than the one the line above is
  // about: it stays changeable while another break is active.
  const upcoming =
    variant === 'page'
      ? breaks.filter(
          (item) => item.id !== current?.id && item.start_date > today
        )
      : [];
  // Another stretch can be added once the current one is settled, and on the
  // way back, for someone who falls ill again. The dates are checked for overlap.
  const showStart = offerStart && (!text || status.phase === 'returning');
  if (
    !text &&
    !showStart &&
    upcoming.length === 0 &&
    past.length === 0 &&
    !dialog
  ) {
    return null;
  }

  return (
    <div className="mb-3 space-y-2" data-testid="time-off">
      {text ? (
        <div
          className="flex flex-col justify-between gap-3 rounded-lg border bg-muted/40 p-3.5 sm:flex-row sm:items-center"
          role="status"
        >
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <Palmtree className="h-4 w-4 shrink-0 text-primary" />
              {text}
            </p>
            {details.map((line) => (
              <p key={line} className="text-xs text-muted-foreground">
                {line}
              </p>
            ))}
            {status.phase === 'choose' &&
            running &&
            (status.plan?.days ?? 0) >= NEW_PLAN_AFTER_DAYS ? (
              <p className="text-xs text-muted-foreground">
                {variant === 'page' ? (
                  t(
                    'timeOff.line.newPlanBelow',
                    'After this long, starting a new plan below is a fair choice too.'
                  )
                ) : (
                  <Link
                    to="/exercises/training-programs"
                    className="underline underline-offset-2"
                  >
                    {t('timeOff.line.newPlan', 'Or start a new plan')}
                  </Link>
                )}
              </p>
            ) : null}
          </div>
          {actions ? (
            <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
          ) : null}
        </div>
      ) : null}
      {showStart ? (
        <Button
          size="sm"
          variant={variant === 'page' ? 'outline' : 'ghost'}
          className={variant === 'page' ? '' : 'h-7 px-2 text-muted-foreground'}
          onClick={() => setDialog({})}
        >
          <Palmtree className="mr-1.5 h-3.5 w-3.5" />
          {t('timeOff.actions.take', 'Take time off')}
        </Button>
      ) : null}
      {upcoming.length > 0 ? (
        <ul className="divide-y rounded-lg border text-sm">
          {upcoming.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-2 px-3.5 py-1.5"
            >
              <span>
                {item.end_date
                  ? t(
                      'timeOff.line.planned',
                      'Time off planned: {{from}} to {{until}}',
                      {
                        from: day(item.start_date),
                        until: day(item.end_date),
                      }
                    )
                  : t(
                      'timeOff.line.plannedFrom',
                      'Time off planned from {{from}}',
                      { from: day(item.start_date) }
                    )}
              </span>
              <span className="flex items-center gap-1">
                <Button
                  {...small}
                  disabled={busy}
                  onClick={() => setDialog({ current: item })}
                >
                  {t('timeOff.actions.change', 'Change')}
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={busy}
                  aria-label={t('timeOff.actions.cancel', 'Cancel time off')}
                  onClick={() =>
                    change.mutate({ type: 'delete', id: item.id })
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {past.length > 0 ? (
        <ul className="divide-y rounded-lg border text-sm">
          {past.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-2 px-3.5 py-1.5"
            >
              <span>
                {t('timeOff.past.row', '{{from}} to {{until}} · {{reason}}', {
                  from: day(item.start_date),
                  until: day(item.end_date ?? item.start_date),
                  reason: reasonLabel(t, item.reason),
                })}
              </span>
              <Button
                size="icon"
                variant="ghost"
                disabled={busy}
                aria-label={t('timeOff.past.remove', 'Remove this time off')}
                onClick={() => change.mutate({ type: 'delete', id: item.id })}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {dialog ? (
        <TimeOffDialog
          today={today}
          current={dialog.current}
          startDay={dialog.startDay}
          program={program}
          garminSent={sentThrough !== null}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
};

export default TimeOffCard;
