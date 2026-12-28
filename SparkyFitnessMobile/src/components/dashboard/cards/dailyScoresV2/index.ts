import { z } from 'zod';
import type { TFunction } from 'i18next';
import { dailyScoresRootQueryKey } from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    showTitle: z.boolean(),
    primary: z.enum(['recovery', 'strain', 'sleep']),
    days: z.enum(['7', '30']),
  })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.dailyScoresV2', {
    defaultValue: 'Daily Scores (Resizable)',
  });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./DailyScoresV2Card') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./DailyScoresV2Card');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'dailyScoresV2',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.dailyScoresV2Subtitle', {
      defaultValue: 'Recovery, Strain and Sleep scores with a resizable trend',
    }),
  category: 'activity',
  preview: 'progress',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 2 },
  maxSize: { columnSpan: 4, rowSpan: 3 },
  heightMode: 'grid',
  offline: true,
  refreshKeys: () => [dailyScoresRootQueryKey],
  onPress: (navigation, { date }) =>
    navigation.navigate('DailyScoresDetail', { date }),
  settings: {
    schema,
    defaults: { showTitle: false, primary: 'recovery', days: '7' },
    loadEditor: loadAdditionEditor<Settings>([
      { key: 'showTitle', label: additionLabels.showTitle },
      {
        key: 'primary',
        label: additionLabels.primary,
        options: [
          { value: 'recovery', label: additionLabels.recovery },
          { value: 'strain', label: additionLabels.strain },
          { value: 'sleep', label: additionLabels.sleep },
        ],
      },
      {
        key: 'days',
        label: additionLabels.days,
        options: [{ value: '7' }, { value: '30' }],
      },
    ]),
  },
  loadPreview: loadAdditionPreview('dailyScoresV2', 'cat-green'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
