import { z } from 'zod';
import type { TFunction } from 'i18next';
import {
  dailySummaryRootQueryKey,
  measurementsQueryKey,
  measurementsRangeQueryKey,
} from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    showTitle: z.boolean(),
    steps: z.boolean(),
    exerciseMinutes: z.boolean(),
    exerciseCalories: z.boolean(),
    outer: z.enum(['steps', 'exerciseMinutes', 'exerciseCalories']),
    history: z.boolean(),
  })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.activityHeart', { defaultValue: 'Activity Heart' });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./ActivityHeartCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./ActivityHeartCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'activityHeart',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.activityHeartSubtitle', {
      defaultValue: 'Steps and logged exercise against your daily goals',
    }),
  category: 'activity',
  preview: 'heart-rate',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 2 },
  maxSize: { columnSpan: 4, rowSpan: 3 },
  heightMode: 'grid',
  offline: true,
  refreshKeys: ({ date }) => [
    dailySummaryRootQueryKey,
    measurementsQueryKey(date),
    measurementsRangeQueryKey(date, date).slice(0, 1),
  ],
  onPress: (navigation, { date }) => {
    const { openCardDiary }: typeof import('../cardDiary') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer Diary initialization until opening the card.
      require('../cardDiary');
    openCardDiary(navigation, date, 'exercise');
  },
  settings: {
    schema,
    defaults: {
      showTitle: true,
      steps: true,
      exerciseMinutes: true,
      exerciseCalories: true,
      outer: 'steps',
      history: true,
    },
    loadEditor: loadAdditionEditor<Settings>([
      { key: 'showTitle', label: additionLabels.showTitle },
      { key: 'steps', label: additionLabels.steps },
      { key: 'exerciseMinutes', label: additionLabels.exerciseMinutes },
      { key: 'exerciseCalories', label: additionLabels.exerciseCalories },
      {
        key: 'outer',
        label: additionLabels.outer,
        options: [
          { value: 'steps', label: additionLabels.steps },
          { value: 'exerciseMinutes', label: additionLabels.exerciseMinutes },
          {
            value: 'exerciseCalories',
            label: additionLabels.exerciseCalories,
          },
        ],
      },
      { key: 'history', label: additionLabels.history },
    ]),
  },
  loadPreview: loadAdditionPreview('activityHeart', 'exercise'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
