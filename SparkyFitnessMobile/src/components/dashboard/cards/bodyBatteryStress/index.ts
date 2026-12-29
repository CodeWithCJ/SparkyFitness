import {
  bodyBatteryStressRootQueryKey,
  dailySummaryQueryKey,
} from '../../../../hooks/queryKeys';
import type {
  DashboardCardMetadata,
  DashboardCardRegistration,
} from '../defineDashboardCard';

const bodyBatteryStress = {
  key: 'bodyBatteryStress',
  dependencies: ['preferences'],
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
  refreshKeys: ({ date }) => [
    bodyBatteryStressRootQueryKey,
    dailySummaryQueryKey(date),
  ],
} satisfies DashboardCardMetadata &
  DashboardCardRegistration & { key: 'bodyBatteryStress' };

export default bodyBatteryStress;
