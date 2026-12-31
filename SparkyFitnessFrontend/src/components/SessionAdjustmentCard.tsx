import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { RunAhead, SessionAdjustmentChange } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  useSessionAdjustment,
  type SessionAdjustmentTarget,
} from '@/hooks/Exercises/useSessionAdjustment';
import { localizeMuscle } from '@/utils/exerciseTaxonomy';

const MINUTE_CHOICES = [20, 30, 45, 60] as const;

function runReasonText(t: TFunction, run: RunAhead): string {
  if (run.kind === 'long') {
    return run.days_ahead === 0
      ? t(
          'sessionAdjustment.reasons.longRunToday',
          "Keeps your legs fresh for today's long run"
        )
      : t(
          'sessionAdjustment.reasons.longRunTomorrow',
          "Keeps your legs fresh for tomorrow's long run"
        );
  }
  return run.days_ahead === 1
    ? t(
        'sessionAdjustment.reasons.hardRunTomorrow',
        "Keeps your legs fresh for tomorrow's hard run"
      )
    : t(
        'sessionAdjustment.reasons.hardRunInTwoDays',
        'Keeps your legs fresh for the hard run in two days'
      );
}

function reasonText(t: TFunction, change: SessionAdjustmentChange): string {
  if (change.reason === 'short_on_time') {
    return t('sessionAdjustment.reasons.time', 'To fit your time');
  }
  if (change.run) return runReasonText(t, change.run);
  if (change.reason === 'low_readiness') {
    return t(
      'sessionAdjustment.reasons.lowReadiness',
      'Your seven-night recovery trend is low'
    );
  }
  const muscle = localizeMuscle(t, change.muscle);
  if (change.cause === 'running') {
    return t(
      'sessionAdjustment.reasons.tiredRunning',
      '{{muscle}}: still tired from running',
      { muscle }
    );
  }
  if (change.cause === 'lifting') {
    return t(
      'sessionAdjustment.reasons.tiredLifting',
      '{{muscle}}: still tired from lifting',
      { muscle }
    );
  }
  return t('sessionAdjustment.reasons.tired', '{{muscle}}: still tired', {
    muscle,
  });
}

interface SessionAdjustmentCardProps {
  target: SessionAdjustmentTarget;
  /** Changes the workout will start with; owned by whatever starts it. */
  accepted: readonly SessionAdjustmentChange[];
  onAcceptedChange: (changes: SessionAdjustmentChange[]) => void;
}

/**
 * Suggested changes to a planned workout before it starts: a reason for each,
 * and nothing happens until the person takes them. They apply to this workout
 * only. Shows nothing while there is nothing to suggest, apart from the way to
 * shorten the workout.
 */
const SessionAdjustmentCard = ({
  target,
  accepted,
  onAcceptedChange,
}: SessionAdjustmentCardProps) => {
  const { t } = useTranslation();
  const [minutes, setMinutes] = useState<number | null>(null);
  const [choosingTime, setChoosingTime] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const { data } = useSessionAdjustment(target, minutes);

  const chooseMinutes = (next: number | null) => {
    setMinutes(next);
    setDismissed(false);
    onAcceptedChange([]);
  };

  const isAccepted = accepted.length > 0;
  // Another time keeps the picker up while its suggestions load, and accepted
  // changes stay in view: the workout still starts with them.
  if (!choosingTime && !isAccepted && !data?.available) return null;

  const shown = isAccepted ? accepted : dismissed ? [] : (data?.changes ?? []);
  // The estimate is for the whole proposal, so it is only shown while all of
  // it is in place: suggested and not turned down, or accepted in full.
  const estimateHolds = isAccepted
    ? accepted.length === (data?.changes.length ?? 0)
    : !dismissed;

  return (
    <div
      className="rounded-lg border bg-background p-3 text-sm"
      data-testid="session-adjustment-card"
    >
      {shown.length > 0 && (
        <div className="mb-3">
          <p className="font-semibold">
            {isAccepted
              ? t('sessionAdjustment.acceptedTitle', 'Changed for this workout')
              : t('sessionAdjustment.title', 'Suggested for today')}
          </p>
          <ul className="mt-2 space-y-2">
            {shown.map((change) => (
              <li
                key={change.position}
                className="flex items-center justify-between gap-3"
              >
                <div>
                  <p>
                    {change.kind === 'fewer_sets'
                      ? t(
                          'sessionAdjustment.fewerSets',
                          '{{name}}: {{sets}} sets instead of {{planned}}',
                          {
                            name: change.exercise_name,
                            sets: change.sets,
                            planned: change.planned_sets,
                          }
                        )
                      : change.replacement
                        ? t(
                            'sessionAdjustment.replace',
                            '{{name}} → {{replacement}}',
                            {
                              name: change.exercise_name,
                              replacement: change.replacement.exercise_name,
                            }
                          )
                        : t('sessionAdjustment.skip', 'Skip {{name}}', {
                            name: change.exercise_name,
                          })}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {reasonText(t, change)}
                  </p>
                </div>
                {isAccepted && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t(
                      'sessionAdjustment.undoFor',
                      'Undo change to {{name}}',
                      { name: change.exercise_name }
                    )}
                    onClick={() => {
                      const left = accepted.filter((c) => c !== change);
                      if (left.length === 0) setDismissed(true);
                      onAcceptedChange(left);
                    }}
                  >
                    {t('sessionAdjustment.undo', 'Undo')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {!isAccepted && (
            <div className="mt-3 flex gap-2">
              <Button size="sm" onClick={() => onAcceptedChange([...shown])}>
                {t('sessionAdjustment.use', 'Use this')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDismissed(true)}
              >
                {t('sessionAdjustment.keep', 'Keep my plan')}
              </Button>
            </div>
          )}
        </div>
      )}

      {choosingTime ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {MINUTE_CHOICES.map((choice) => (
              <Button
                key={choice}
                size="sm"
                variant={minutes === choice ? 'default' : 'outline'}
                aria-pressed={minutes === choice}
                onClick={() => chooseMinutes(choice)}
              >
                {t('sessionAdjustment.minutes', '{{minutes}} min', {
                  minutes: choice,
                })}
              </Button>
            ))}
            <Button
              size="sm"
              variant="link"
              onClick={() => {
                setChoosingTime(false);
                chooseMinutes(null);
              }}
            >
              {t('sessionAdjustment.fullTime', 'I have time')}
            </Button>
          </div>
          {minutes !== null && data && estimateHolds && (
            <p className="mt-2 text-xs text-muted-foreground" role="status">
              {data.fits_time === false
                ? t(
                    'sessionAdjustment.tooLong',
                    'Even shortened, this takes about {{minutes}} minutes.',
                    { minutes: data.estimated_minutes ?? 0 }
                  )
                : t(
                    'sessionAdjustment.fits',
                    'About {{minutes}} minutes with this plan.',
                    { minutes: data.estimated_minutes ?? 0 }
                  )}
            </p>
          )}
        </>
      ) : (
        <Button
          size="sm"
          variant="link"
          className="h-auto p-0"
          onClick={() => setChoosingTime(true)}
        >
          {t('sessionAdjustment.shortOnTime', 'Short on time?')}
        </Button>
      )}
    </div>
  );
};

export default SessionAdjustmentCard;
