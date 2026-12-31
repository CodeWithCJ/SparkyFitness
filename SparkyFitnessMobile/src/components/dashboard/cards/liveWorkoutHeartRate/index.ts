import { z } from 'zod';
import type { TFunction } from 'i18next';
import { heartRateSamplesQueryKeyRoot } from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    showTitle: z.boolean(),
    zone: z.boolean(),
    context: z.boolean(),
    idle: z.enum(['idleWorkout', 'latestSynced']),
  })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.liveWorkoutHeartRate', {
    defaultValue: 'Live Workout Heart Rate',
  });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./LiveWorkoutHeartRateCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./LiveWorkoutHeartRateCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'liveWorkoutHeartRate',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.liveWorkoutHeartRateSubtitle', {
      defaultValue: 'Heart rate during your current workout',
    }),
  category: 'activity',
  preview: 'heart-rate',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 1 },
  maxSize: { columnSpan: 4, rowSpan: 2 },
  heightMode: 'grid',
  offline: true,
  refreshKeys: () => [heartRateSamplesQueryKeyRoot],

  settings: {
    schema,
    defaults: {
      showTitle: true,
      zone: true,
      context: true,
      idle: 'idleWorkout',
    },
    loadEditor: loadAdditionEditor<Settings>([
      { key: 'showTitle', label: additionLabels.showTitle },
      { key: 'zone', label: additionLabels.zone },
      { key: 'context', label: additionLabels.context },
      {
        key: 'idle',
        label: additionLabels.idle,
        options: [
          { value: 'idleWorkout', label: additionLabels.idleWorkout },
          { value: 'latestSynced', label: additionLabels.latestSynced },
        ],
      },
    ]),
  },
  loadPreview: loadAdditionPreview('liveWorkoutHeartRate', 'heart-rate'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
