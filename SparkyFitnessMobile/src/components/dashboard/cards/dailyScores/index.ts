import { dailyScoresRootQueryKey } from '../../../../hooks/queryKeys';
import { defineDashboardCard } from '../defineDashboardCard';

export default defineDashboardCard({
  key: 'dailyScores',
  title: (t) =>
    t('dashboardSettings.dailyScores', { defaultValue: 'Daily Scores' }),
  description: (t) =>
    t('dashboardSettings.dailyScoresSubtitle', {
      defaultValue:
        'Show Recovery, Strain and Sleep scores against your own history',
    }),
  category: 'activity',
  preview: 'progress',
  defaultVisible: true,
  loadView: async () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./DailyScoresDashboardCard') as typeof import('./DailyScoresDashboardCard'),
  refreshKeys: () => [dailyScoresRootQueryKey],
  onPress: (navigation, { date }) =>
    navigation.navigate('DailyScoresDetail', { date }),
});
