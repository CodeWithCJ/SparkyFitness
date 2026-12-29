import { z } from 'zod';
import type { TFunction } from 'i18next';
import {
  runProgramQueryKey,
  workoutPlansRootQueryKey,
  trainingCalendarRootQueryKey,
} from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    showTitle: z.boolean(),
    sport: z.enum(['all', 'strength', 'running']),
    completedSessions: z.boolean(),
  })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.nextWorkout', { defaultValue: 'Next Workout' });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./NextWorkoutCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./NextWorkoutCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'nextWorkout',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.nextWorkoutSubtitle', {
      defaultValue: 'Selected-day and upcoming training sessions',
    }),
  category: 'activity',
  preview: 'exercise',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 2 },
  maxSize: { columnSpan: 4, rowSpan: 3 },
  heightMode: 'grid',
  offline: true,
  refreshKeys: () => [
    trainingCalendarRootQueryKey,
    workoutPlansRootQueryKey,
    runProgramQueryKey,
  ],

  settings: {
    schema,
    defaults: { showTitle: true, sport: 'all', completedSessions: true },
    loadEditor: loadAdditionEditor<Settings>([
      { key: 'showTitle', label: additionLabels.showTitle },
      {
        key: 'sport',
        label: additionLabels.sport,
        options: [
          { value: 'all', label: additionLabels.all },
          { value: 'strength', label: additionLabels.strength },
          { value: 'running', label: additionLabels.running },
        ],
      },
      { key: 'completedSessions', label: additionLabels.completedSessions },
    ]),
  },
  loadPreview: loadAdditionPreview('nextWorkout', 'sport-strength'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
