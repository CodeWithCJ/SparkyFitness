import type { TFunction } from 'i18next';
import type {
  TrainingBreakReason,
  TrainingBreakReturnPlan,
} from '@workspace/shared';

export const reasonLabel = (t: TFunction, reason: TrainingBreakReason) => {
  switch (reason) {
    case 'sick':
      return t('timeOff.reason.sick', 'Sick');
    case 'away':
      return t('timeOff.reason.away', 'Away');
    case 'break':
      return t('timeOff.reason.break', 'Just need a break');
  }
};

/** What coming back gently changes, one line per kind of training. */
export const returnPlanLines = (
  t: TFunction,
  plan: TrainingBreakReturnPlan,
  hasProgram: boolean
): string[] => {
  const lines: string[] = [];
  const { runs, lifts } = plan;
  if (hasProgram && runs.count > 0) {
    const count = { count: runs.count, percent: Math.abs(runs.percent) };
    if (runs.percent === 0) {
      lines.push(
        t('timeOff.plan.runsEasy', {
          ...count,
          defaultValue_one: 'Your next workout is an easy one.',
          defaultValue_other: 'Your next {{count}} workouts are easy ones.',
        })
      );
    } else if (runs.easy_only) {
      lines.push(
        t('timeOff.plan.runsShorterEasy', {
          ...count,
          defaultValue_one:
            'Your next workout is {{percent}}% shorter, with no hard parts.',
          defaultValue_other:
            'Your next {{count}} workouts are {{percent}}% shorter, with no hard parts.',
        })
      );
    } else {
      lines.push(
        t('timeOff.plan.runsShorter', {
          ...count,
          defaultValue_one: 'Your next workout is {{percent}}% shorter.',
          defaultValue_other:
            'Your next {{count}} workouts are {{percent}}% shorter.',
        })
      );
    }
  }
  if (lifts.kind === 'oneSetFewer') {
    lines.push(
      t(
        'timeOff.plan.oneSetFewer',
        'Your first strength session has one set fewer.'
      )
    );
  } else if (lifts.kind === 'halfSets') {
    lines.push(
      lifts.load_factor < 1
        ? t(
            'timeOff.plan.halfSetsLighter',
            'Strength sessions have about half the sets at {{percent}}% of the weight for {{days}} days.',
            {
              percent: Math.round(lifts.load_factor * 100),
              days: lifts.days,
            }
          )
        : t(
            'timeOff.plan.halfSets',
            'Strength sessions have about half the sets for {{days}} days.',
            { days: lifts.days }
          )
    );
  }
  return lines;
};
