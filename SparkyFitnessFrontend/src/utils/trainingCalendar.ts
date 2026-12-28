import type { TFunction } from 'i18next';
import type {
  DayMark,
  LoadSportGroup,
  TrainingConflict,
} from '@workspace/shared';
import { formatDayLabel } from '@/utils/runPrograms';

/** Dot colors: what happened to a planned session, or extra work. */
export const MARK_COLORS: Record<DayMark['status'], string> = {
  done: '#22c55e',
  partial: '#f59e0b',
  missed: '#ef4444',
  upcoming: '#3b82f6',
  extra: '#a855f7',
};

export function markStatusLabel(
  t: TFunction,
  status: DayMark['status']
): string {
  switch (status) {
    case 'done':
      return t('trainingCalendar.status.done', 'Done');
    case 'partial':
      return t('trainingCalendar.status.partial', 'Partly done');
    case 'missed':
      return t('trainingCalendar.status.missed', 'Missed');
    case 'extra':
      return t('trainingCalendar.status.extra', 'Not planned');
    default:
      return t('trainingCalendar.status.upcoming', 'Upcoming');
  }
}

export function sportGroupLabel(t: TFunction, sport: LoadSportGroup): string {
  switch (sport) {
    case 'running':
      return t('trainingCalendar.sport.running', 'Running');
    case 'cycling':
      return t('trainingCalendar.sport.cycling', 'Cycling');
    case 'walking':
      return t('trainingCalendar.sport.walking', 'Walking');
    case 'cardio':
      return t('trainingCalendar.sport.cardio', 'Cardio');
    case 'strength':
      return t('trainingCalendar.sport.strength', 'Strength');
    default:
      return t('trainingCalendar.sport.other', 'Other');
  }
}

/** What clashes and why it is worth a look. */
export function conflictText(
  t: TFunction,
  conflict: TrainingConflict,
  locale: string
): { title: string; detail: string } {
  const dates = {
    first: formatDayLabel(conflict.days[0] ?? conflict.day, locale),
    last: formatDayLabel(conflict.days.at(-1) ?? conflict.day, locale),
  };
  switch (conflict.kind) {
    case 'legsOnLongRun':
      return {
        title: t(
          'trainingCalendar.tips.legsOnLongRun.title',
          'Heavy legs on a long run day'
        ),
        detail: t(
          'trainingCalendar.tips.legsOnLongRun.detail',
          '{{first}} has both a heavy leg day and your long run. Moving the leg day leaves fresher legs for the run.',
          dates
        ),
      };
    case 'legsBeforeLongRun':
      return {
        title: t(
          'trainingCalendar.tips.legsBeforeLongRun.title',
          'Heavy legs before a long run'
        ),
        detail: t(
          'trainingCalendar.tips.legsBeforeLongRun.detail',
          '{{first}} is a heavy leg day and {{last}} is your long run. Moving the leg day leaves fresher legs for the run.',
          dates
        ),
      };
    case 'legsBeforeHardRun':
      return {
        title: t(
          'trainingCalendar.tips.legsBeforeHardRun.title',
          'Heavy legs close to a hard run'
        ),
        detail: t(
          'trainingCalendar.tips.legsBeforeHardRun.detail',
          '{{first}} is a heavy leg day and {{last}} is a hard run. More space helps, and so does doing both on the same day.',
          dates
        ),
      };
    case 'demandingDays':
      return {
        title: t(
          'trainingCalendar.tips.demandingDays.title',
          'Demanding days in a row'
        ),
        detail: t(
          'trainingCalendar.tips.demandingDays.detail',
          'Every day from {{first}} to {{last}} has a long run, a hard run or heavy legs. An easier day in between helps you recover.',
          dates
        ),
      };
    default:
      return {
        title: t(
          'trainingCalendar.tips.noRestDay.title',
          'No rest day this week'
        ),
        detail: t(
          'trainingCalendar.tips.noRestDay.detail',
          'Every day from {{first}} to {{last}} has a session planned. A day off helps you recover.',
          dates
        ),
      };
  }
}
