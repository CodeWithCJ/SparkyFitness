import type { TFunction } from 'i18next';
import type {
  LoadSportGroup,
  PlannedItem,
  PlannedStatus,
  TrainingConflict,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../localization';
import { formatDate } from './dateUtils';
import { programName } from '../components/recording/RunProgramCard';

export function sportLoadLabel(t: TFunction, sport: LoadSportGroup): string {
  switch (sport) {
    case 'running':
      return t('trainingCalendar.sport.running', { defaultValue: 'Running' });
    case 'cycling':
      return t('trainingCalendar.sport.cycling', { defaultValue: 'Cycling' });
    case 'walking':
      return t('trainingCalendar.sport.walking', { defaultValue: 'Walking' });
    case 'cardio':
      return t('trainingCalendar.sport.cardio', { defaultValue: 'Cardio' });
    case 'strength':
      return t('trainingCalendar.sport.strength', { defaultValue: 'Strength' });
    default:
      return t('trainingCalendar.sport.other', { defaultValue: 'Other' });
  }
}

export function plannedStatusLabel(
  t: TFunction,
  status: PlannedStatus
): string {
  switch (status) {
    case 'done':
      return t('trainingCalendar.status.done', { defaultValue: 'Done' });
    case 'partial':
      return t('trainingCalendar.status.partial', {
        defaultValue: 'Partly done',
      });
    case 'missed':
      return t('trainingCalendar.status.missed', { defaultValue: 'Missed' });
    default:
      return t('trainingCalendar.status.upcoming', {
        defaultValue: 'Upcoming',
      });
  }
}

/** A planned item's name: the program and workout number, or the plan's own name. */
export function plannedItemLabel(t: TFunction, item: PlannedItem): string {
  if (item.source === 'runProgram' && item.programId) {
    return t('trainingCalendar.programWorkout', {
      name: programName(t, item.programId),
      number: formatLocalizedNumber(item.workoutNumber ?? 1),
      defaultValue: '{{name}} · workout {{number}}',
    });
  }
  return (
    item.label ??
    t('trainingCalendar.workoutPlanFallback', { defaultValue: 'Workout plan' })
  );
}

/** What a screen reader says for a sport icon: the sport and the status. */
export function markA11yLabel(
  t: TFunction,
  sport: LoadSportGroup,
  status: PlannedStatus | 'extra'
): string {
  return t('trainingCalendar.markA11y', {
    sport: sportLoadLabel(t, sport),
    status:
      status === 'extra'
        ? t('trainingCalendar.extraA11y', {
            defaultValue: 'extra, not planned',
          })
        : plannedStatusLabel(t, status),
    defaultValue: '{{sport}}, {{status}}',
  });
}

/** What clashes and why it is worth a look. */
export function conflictText(
  t: TFunction,
  conflict: TrainingConflict,
  locale: string
): { title: string; detail: string } {
  const dates = {
    first: formatDate(conflict.days[0] ?? conflict.day, locale),
    last: formatDate(conflict.days.at(-1) ?? conflict.day, locale),
  };
  switch (conflict.kind) {
    case 'legsOnLongRun':
      return {
        title: t('trainingCalendar.tips.legsOnLongRun.title', {
          defaultValue: 'Heavy legs on a long run day',
        }),
        detail: t('trainingCalendar.tips.legsOnLongRun.detail', {
          ...dates,
          defaultValue:
            '{{first}} has both a heavy leg day and your long run. Moving the leg day leaves fresher legs for the run.',
        }),
      };
    case 'legsBeforeLongRun':
      return {
        title: t('trainingCalendar.tips.legsBeforeLongRun.title', {
          defaultValue: 'Heavy legs before a long run',
        }),
        detail: t('trainingCalendar.tips.legsBeforeLongRun.detail', {
          ...dates,
          defaultValue:
            '{{first}} is a heavy leg day and {{last}} is your long run. Moving the leg day leaves fresher legs for the run.',
        }),
      };
    case 'legsBeforeHardRun':
      return {
        title: t('trainingCalendar.tips.legsBeforeHardRun.title', {
          defaultValue: 'Heavy legs close to a hard run',
        }),
        detail: t('trainingCalendar.tips.legsBeforeHardRun.detail', {
          ...dates,
          defaultValue:
            '{{first}} is a heavy leg day and {{last}} is a hard run. More space helps, and so does doing both on the same day.',
        }),
      };
    case 'demandingDays':
      return {
        title: t('trainingCalendar.tips.demandingDays.title', {
          defaultValue: 'Demanding days in a row',
        }),
        detail: t('trainingCalendar.tips.demandingDays.detail', {
          ...dates,
          defaultValue:
            'Every day from {{first}} to {{last}} has a long run, a hard run or heavy legs. An easier day in between helps you recover.',
        }),
      };
    default:
      return {
        title: t('trainingCalendar.tips.noRestDay.title', {
          defaultValue: 'No rest day this week',
        }),
        detail: t('trainingCalendar.tips.noRestDay.detail', {
          ...dates,
          defaultValue:
            'Every day from {{first}} to {{last}} has a session planned. A day off helps you recover.',
        }),
      };
  }
}
