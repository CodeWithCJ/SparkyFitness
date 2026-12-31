import { z } from 'zod';
import type { TFunction } from 'i18next';
import { trainingCalendarRootQueryKey } from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    showTitle: z.boolean(),
    sport: z.enum(['all', 'strength', 'running']),
    sessions: z.enum(['both', 'planned', 'completed']),
    weeklyTotal: z.boolean(),
  })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.trainingCalendar', {
    defaultValue: 'Training Calendar',
  });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./TrainingCalendarCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./TrainingCalendarCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'trainingCalendar',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.trainingCalendarSubtitle', {
      defaultValue: 'Planned and completed sessions in a week or month',
    }),
  category: 'activity',
  preview: 'journal',
  defaultVisible: false,
  defaultSize: { columnSpan: 4, rowSpan: 2 },
  maxSize: { columnSpan: 4, rowSpan: 4 },
  heightMode: 'grid',
  offline: true,
  refreshKeys: () => [trainingCalendarRootQueryKey],

  settings: {
    schema,
    defaults: {
      showTitle: true,
      sport: 'all',
      sessions: 'both',
      weeklyTotal: true,
    },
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
      {
        key: 'sessions',
        label: additionLabels.sessions,
        options: [
          { value: 'both', label: additionLabels.both },
          { value: 'planned', label: additionLabels.planned },
          { value: 'completed', label: additionLabels.completed },
        ],
      },
      { key: 'weeklyTotal', label: additionLabels.weeklyTotal },
    ]),
  },
  loadPreview: loadAdditionPreview('trainingCalendar', 'sport-running'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
