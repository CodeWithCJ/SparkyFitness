import { achievementsQueryKeyRoot } from '../../../../hooks/queryKeys';
import { defineDashboardCard } from '../defineDashboardCard';

const loadView = async () => {
  const { default: View, Sample }: typeof import('./AchievementsCard') =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
    require('./AchievementsCard');
  return { default: View, Sample };
};

export default defineDashboardCard({
  key: 'achievements',
  title: (t) => t('achievements.title', { defaultValue: 'Achievements' }),
  description: (t) =>
    t('dashboardSettings.achievementsSubtitle', {
      defaultValue: "Show your level, today's XP and weekly quests",
    }),
  category: 'general',
  preview: 'trophy',
  defaultVisible: true,
  feature: 'achievements',
  hidesWithoutData: true,
  refreshKeys: () => [achievementsQueryKeyRoot],
  onPress: (navigation) => navigation.navigate('Achievements'),
  loadView,
  loadSample: async () => ({ default: (await loadView()).Sample }),
});
