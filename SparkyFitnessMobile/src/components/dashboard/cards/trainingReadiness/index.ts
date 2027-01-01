import { z } from 'zod';
import type { TFunction } from 'i18next';
import { fitnessFatigueRootQueryKey } from '../../../../hooks/queryKeys';

import { loadAdditionEditor, loadAdditionPreview } from '../additionResources';
import { additionLabels } from '../additionLabels';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({ showTitle: z.boolean(), factors: z.boolean(), form: z.boolean() })
  .strict();
export type Settings = z.infer<typeof schema>;

export const title = (t: TFunction) =>
  t('dashboardAdditions.trainingReadiness', {
    defaultValue: 'Training Readiness',
  });

const loadView = async () => {
  const { default: View, Sample }: typeof import('./TrainingReadinessCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./TrainingReadinessCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'trainingReadiness',
  title,
  description: (t: TFunction) =>
    t('dashboardAdditions.trainingReadinessSubtitle', {
      defaultValue: 'Today\u2019s recovery signals and training guidance',
    }),
  category: 'activity',
  preview: 'page-activity',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 2 },
  maxSize: { columnSpan: 4, rowSpan: 3 },
  heightMode: 'grid',
  offline: true,
  refreshKeys: () => [fitnessFatigueRootQueryKey],
  onPress: (navigation) => navigation.navigate('ExerciseStatistics'),
  settings: {
    schema,
    defaults: { showTitle: true, factors: true, form: false },
    loadEditor: loadAdditionEditor<Settings>([
      { key: 'showTitle', label: additionLabels.showTitle },
      { key: 'factors', label: additionLabels.factors },
      { key: 'form', label: additionLabels.form },
    ]),
  },
  loadPreview: loadAdditionPreview('trainingReadiness', 'icon-success'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
