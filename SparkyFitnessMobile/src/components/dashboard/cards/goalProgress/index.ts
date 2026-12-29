import { z } from 'zod';
import type { TFunction } from 'i18next';
import { nutrientGoalPreferencesQueryKey } from '../../../../hooks/useGoals';
import { dailySummaryRootQueryKey } from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    showTitle: z.boolean(),
    metric: z.enum(['calories', 'protein', 'water']),
  })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.goalProgress', { defaultValue: 'Goal Progress' });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./GoalProgressCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./GoalProgressCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'goalProgress',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.goalProgressSubtitle', {
      defaultValue: 'Calories, protein or hydration against your daily target',
    }),
  category: 'nutrition',
  preview: 'progress',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 1 },
  maxSize: { columnSpan: 4, rowSpan: 2 },
  heightMode: 'grid',
  offline: true,
  refreshKeys: () => [
    dailySummaryRootQueryKey,
    nutrientGoalPreferencesQueryKey,
  ],

  settings: {
    schema,
    defaults: { showTitle: true, metric: 'calories' },
    loadEditor: loadAdditionEditor<Settings>([
      { key: 'showTitle', label: additionLabels.showTitle },
      {
        key: 'metric',
        label: additionLabels.metric,
        options: [
          { value: 'calories', label: additionLabels.calories },
          { value: 'protein', label: additionLabels.protein },
          { value: 'water', label: additionLabels.water },
        ],
      },
    ]),
  },
  loadPreview: loadAdditionPreview('goalProgress', 'calories'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
