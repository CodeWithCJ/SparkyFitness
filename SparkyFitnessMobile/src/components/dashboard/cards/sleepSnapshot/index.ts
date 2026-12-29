import { z } from 'zod';
import type { TFunction } from 'i18next';
import { sleepDayQueryKey } from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    showTitle: z.boolean(),
    headline: z.enum(['duration', 'score']),
    stages: z.boolean(),
  })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.sleepSnapshot', { defaultValue: 'Sleep Snapshot' });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./SleepSnapshotCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./SleepSnapshotCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'sleepSnapshot',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.sleepSnapshotSubtitle', {
      defaultValue: 'Your main night of sleep, score and stages',
    }),
  category: 'wellness',
  preview: 'page-moon',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 2 },
  maxSize: { columnSpan: 4, rowSpan: 3 },
  heightMode: 'grid',
  offline: true,
  dependencies: ['preferences'],
  refreshKeys: ({ date }) => [sleepDayQueryKey(date)],

  settings: {
    schema,
    defaults: { showTitle: true, headline: 'duration', stages: true },
    loadEditor: loadAdditionEditor<Settings>([
      { key: 'showTitle', label: additionLabels.showTitle },
      {
        key: 'headline',
        label: additionLabels.headline,
        options: [
          { value: 'duration', label: additionLabels.duration },
          { value: 'score', label: additionLabels.score },
        ],
      },
      { key: 'stages', label: additionLabels.stages },
    ]),
  },
  loadPreview: loadAdditionPreview('sleepSnapshot', 'cat-violet'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
