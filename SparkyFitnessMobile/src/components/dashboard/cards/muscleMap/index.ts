import { z } from 'zod';
import type { TFunction } from 'i18next';
import { exerciseDashboardQueryKey } from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    showTitle: z.boolean(),
    days: z.enum(['7', '30', '90']),
    figure: z.enum(['both', 'front', 'back']),
    listMuscles: z.boolean(),
    listPosition: z.enum(['bottom', 'left', 'right']),
  })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.muscleMap', { defaultValue: 'Muscle Map' });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./MuscleMapCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./MuscleMapCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'muscleMap',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.muscleMapSubtitle', {
      defaultValue: 'Working sets by primary muscle',
    }),
  category: 'activity',
  preview: 'measurements',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 2 },
  maxSize: { columnSpan: 4, rowSpan: 3 },
  heightMode: 'grid',
  offline: true,
  refreshKeys: ({ date }) => [
    exerciseDashboardQueryKey(date, date).slice(0, 1),
  ],
  onPress: (navigation) => navigation.navigate('ExerciseStatistics'),
  settings: {
    schema,
    defaults: {
      showTitle: true,
      days: '7',
      figure: 'both',
      listMuscles: true,
      listPosition: 'bottom',
    },
    loadEditor: loadAdditionEditor<Settings>([
      { key: 'showTitle', label: additionLabels.showTitle },
      {
        key: 'days',
        label: additionLabels.days,
        options: [{ value: '7' }, { value: '30' }, { value: '90' }],
      },
      {
        key: 'figure',
        label: additionLabels.figure,
        options: [
          { value: 'both', label: additionLabels.both },
          { value: 'front', label: additionLabels.front },
          { value: 'back', label: additionLabels.back },
        ],
      },
      { key: 'listMuscles', label: additionLabels.listMuscles },
      {
        key: 'listPosition',
        label: additionLabels.listPosition,
        options: [
          { value: 'bottom', label: additionLabels.bottom },
          { value: 'left', label: additionLabels.left },
          { value: 'right', label: additionLabels.right },
        ],
      },
    ]),
  },
  loadPreview: loadAdditionPreview('muscleMap', 'icon-success'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
