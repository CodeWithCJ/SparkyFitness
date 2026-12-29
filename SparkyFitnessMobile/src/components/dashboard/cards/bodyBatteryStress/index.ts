import {
  bodyBatteryStressRootQueryKey,
  dailySummaryQueryKey,
} from '../../../../hooks/queryKeys';
import { defineDashboardCard } from '../defineDashboardCard';

export default defineDashboardCard({
  key: 'bodyBatteryStress',
  title: (t) =>
    t('dashboardSettings.bodyBatteryStress', {
      defaultValue: 'Body Battery & Stress',
    }),
  description: (t) =>
    t('dashboardSettings.bodyBatteryStressSubtitle', {
      defaultValue: "Show your watch's Body Battery over the day's stress",
    }),
  category: 'wellness',
  preview: 'heart-variability',
  defaultVisible: true,
  hidesWithoutData: true,
  loadView: async () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('../../../BodyBatteryStressCard') as typeof import('../../../BodyBatteryStressCard'),
  refreshKeys: ({ date }) => [
    bodyBatteryStressRootQueryKey,
    dailySummaryQueryKey(date),
  ],
});
