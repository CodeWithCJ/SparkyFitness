import type { TFunction } from 'i18next';
import {
  seasonStatus,
  type RunProgramResponse,
  type PlannedSeason,
  type SeasonBlockResponse,
  type SeasonStatus,
} from '@workspace/shared';
import { racePlanTitles } from '../components/recording/RaceFormParts';
import { programName } from '../components/recording/RunProgramCard';
import { formatDayLabel } from './dayLabel';
import { weekdayLabel } from './weekdayLabel';

export const seasonStatusOf = (
  season: PlannedSeason,
  program: RunProgramResponse | null,
  today: string
): SeasonStatus<SeasonBlockResponse> =>
  seasonStatus(
    season.blocks,
    program && {
      program_id: program.program_id,
      next_index: program.next_index,
      total: program.workouts?.length ?? 0,
    },
    today
  );

/** A block's program, or the race plan it will become. */
export const seasonBlockName = (
  t: TFunction,
  season: Pick<PlannedSeason, 'race_distance'>,
  programId: string | null
): string =>
  programId
    ? programName(t, programId)
    : racePlanTitles(t, season.race_distance).plan;

/** Where the person is in their season, in a sentence. */
export function seasonStatusText(
  t: TFunction,
  season: PlannedSeason,
  { next, ready, over }: SeasonStatus<SeasonBlockResponse>
): string {
  if (over) {
    return t('runPrograms.season.over', {
      defaultValue:
        'Race day has passed. Plan a new season when you are ready.',
    });
  }
  if (!next) {
    return t('runPrograms.season.lastBlock', {
      defaultValue: 'This is the last block. Good luck on race day!',
    });
  }
  return ready
    ? t('runPrograms.season.ready', {
        name: seasonBlockName(t, season, next.program_id),
        defaultValue: 'It is time for the next block: {{name}}.',
      })
    : t('runPrograms.season.upcoming', {
        date: formatDayLabel(next.start_date, 'long'),
        defaultValue:
          'The next block is planned for {{date}}. You can start it sooner.',
      });
}

/** "Mon, Wed, Sun". */
export const dayList = (days: readonly number[]): string =>
  days.map((day) => weekdayLabel(day, 'short')).join(', ');
