import { z } from 'zod';
import type { TFunction } from 'i18next';
import {
  measurementsRangeQueryKey,
  latestMeasurementsOnOrBeforeRootQueryKey,
} from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    showTitle: z.boolean(),
    pinned: z.enum(['bodyFat', 'weight', 'muscleMass', 'bodyWater']),
    days: z.enum(['30', '7', '90']),
    otherMetrics: z.boolean(),
    plotWeight: z.boolean(),
    plotBodyFat: z.boolean(),
    plotMuscleMass: z.boolean(),
    plotBodyWater: z.boolean(),
  })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.bodyComposition', { defaultValue: 'Body Composition' });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./BodyCompositionCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./BodyCompositionCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'bodyComposition',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.bodyCompositionSubtitle', {
      defaultValue: 'Recent body measurements and trends',
    }),
  category: 'wellness',
  preview: 'bars',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 2 },
  maxSize: { columnSpan: 4, rowSpan: 3 },
  heightMode: 'grid',
  offline: true,
  refreshKeys: ({ date }) => [
    measurementsRangeQueryKey(date, date).slice(0, 1),
    latestMeasurementsOnOrBeforeRootQueryKey,
  ],
  onPress: (navigation) => navigation.navigate('MeasurementsReport'),
  settings: {
    schema,
    defaults: {
      showTitle: true,
      pinned: 'bodyFat',
      days: '30',
      otherMetrics: true,
      plotWeight: false,
      plotBodyFat: false,
      plotMuscleMass: false,
      plotBodyWater: false,
    },
    loadEditor: loadAdditionEditor<Settings>([
      { key: 'showTitle', label: additionLabels.showTitle },
      {
        key: 'pinned',
        label: additionLabels.pinned,
        options: [
          { value: 'bodyFat', label: additionLabels.bodyFat },
          { value: 'weight', label: additionLabels.weight },
          { value: 'muscleMass', label: additionLabels.muscleMass },
          { value: 'bodyWater', label: additionLabels.bodyWater },
        ],
      },
      {
        key: 'days',
        label: additionLabels.days,
        options: [{ value: '30' }, { value: '7' }, { value: '90' }],
      },
      { key: 'otherMetrics', label: additionLabels.otherMetrics },
      { key: 'plotWeight', label: additionLabels.plotWeight },
      { key: 'plotBodyFat', label: additionLabels.plotBodyFat },
      { key: 'plotMuscleMass', label: additionLabels.plotMuscleMass },
      { key: 'plotBodyWater', label: additionLabels.plotBodyWater },
    ]),
  },
  loadPreview: loadAdditionPreview('bodyComposition', 'cat-violet'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
