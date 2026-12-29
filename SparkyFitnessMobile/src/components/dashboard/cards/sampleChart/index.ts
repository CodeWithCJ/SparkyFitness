import { z } from 'zod';
import { defineDashboardCard } from '../defineDashboardCard';

const schema = z
  .object({
    display: z.enum(['bars', 'line']),
    values: z.boolean(),
    labels: z.boolean(),
  })
  .strict();

export type SampleChartSettings = z.infer<typeof schema>;

const loadChart = async () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
  require('./SampleChart') as typeof import('./SampleChart');

export default defineDashboardCard({
  key: 'layoutDemo',
  category: 'general',
  title: (t) => t('dashboardPages.demo', { defaultValue: 'Sample chart' }),
  description: (t) =>
    t('dashboardPages.demoDescription', {
      defaultValue: 'Try different chart sizes and display settings.',
    }),
  preview: 'bars',
  defaultVisible: false,
  defaultSize: { columnSpan: 2, rowSpan: 2 },
  minSize: { columnSpan: 2, rowSpan: 1 },
  maxSize: { columnSpan: 4, rowSpan: 3 },
  heightMode: 'grid',
  offline: true,
  isNew: true,
  loadView: loadChart,
  loadPreview: loadChart,
  loadSample: loadChart,
  settings: {
    schema,
    defaults: { display: 'bars', values: true, labels: true },
    loadEditor: async () =>
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
      require('./SampleChartEditor') as typeof import('./SampleChartEditor'),
  },
});
