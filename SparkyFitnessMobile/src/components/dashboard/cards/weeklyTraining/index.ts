import { z } from 'zod';
import type { TFunction } from 'i18next';
import { trainingCalendarRootQueryKey } from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    showTitle: z.boolean(),
    weeks: z.enum(['4', '8']),
    chartBy: z.enum(['minutes', 'sessions']),
    sport: z.enum(['all', 'strength', 'running']),
  })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.weeklyTraining', { defaultValue: 'Weekly Training' });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./WeeklyTrainingCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./WeeklyTrainingCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'weeklyTraining',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.weeklyTrainingSubtitle', {
      defaultValue: 'Weekly sessions, minutes and plan completion by sport',
    }),
  category: 'activity',
  preview: 'bars',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 2 },
  maxSize: { columnSpan: 4, rowSpan: 3 },
  heightMode: 'grid',
  offline: true,
  refreshKeys: () => [trainingCalendarRootQueryKey],
  onPress: (navigation, { date }) =>
    navigation.navigate('TrainingCalendar', { date }),
  settings: {
    schema,
    defaults: { showTitle: true, weeks: '4', chartBy: 'minutes', sport: 'all' },
    loadEditor: loadAdditionEditor<Settings>([
      { key: 'showTitle', label: additionLabels.showTitle },
      {
        key: 'weeks',
        label: additionLabels.weeks,
        options: [{ value: '4' }, { value: '8' }],
      },
      {
        key: 'chartBy',
        label: additionLabels.chartBy,
        options: [
          { value: 'minutes', label: additionLabels.minutes },
          { value: 'sessions', label: additionLabels.sessions },
        ],
      },
      {
        key: 'sport',
        label: additionLabels.sport,
        options: [
          { value: 'all', label: additionLabels.all },
          { value: 'strength', label: additionLabels.strength },
          { value: 'running', label: additionLabels.running },
        ],
      },
    ]),
  },
  loadPreview: loadAdditionPreview('weeklyTraining', 'sport-strength'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
