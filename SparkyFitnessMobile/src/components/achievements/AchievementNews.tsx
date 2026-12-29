import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import { unseenAchievements } from '@workspace/shared';
import { startedOn } from '../../hooks/queryOwner';
import {
  achievementsOverviewQueryKey,
  useAchievements,
  useAchievementsStatus,
  useMarkAchievementsSeen,
} from '../../hooks/useAchievements';
import { earnedTitle } from '../../utils/achievementCopy';
import { navigationRef } from '../ActiveWorkoutBar';

/**
 * One quiet message for a new level or badge, wherever the person is in the
 * app. Marked as seen right away, so no device says it again.
 */
const AchievementNews: React.FC = () => {
  const { t } = useTranslation();
  const { isAvailable } = useAchievementsStatus();
  const { data } = useAchievements({ enabled: isAvailable });
  const { mutate: markSeen } = useMarkAchievementsSeen();
  const queryClient = useQueryClient();
  const announced = useRef<{
    key: string;
    account: ReturnType<typeof startedOn>;
  } | null>(null);

  useEffect(() => {
    if (!isAvailable || !data) return;
    const { level, badges } = unseenAchievements(data);
    if (level === null && badges.length === 0) return;
    const key = JSON.stringify([
      level,
      badges.map((b) => `${b.badge}:${b.tier}`),
    ]);
    // Another account or server can have the same news: it gets its own.
    const last = announced.current;
    if (last?.key === key && last.account.isCurrent()) return;
    announced.current = {
      key,
      account: startedOn(queryClient, achievementsOverviewQueryKey),
    };
    const levelText =
      level === null
        ? null
        : t('achievements.news.level', {
            defaultValue: 'You reached level {{level}}',
            level,
          });
    const badgeText =
      badges.length === 0
        ? null
        : badges.length === 1
          ? t('achievements.news.badge', {
              defaultValue: 'New badge: {{name}}',
              name: earnedTitle(t, badges[0]!),
            })
          : t('achievements.news.badges', {
              count: badges.length,
              defaultValue: '{{count}} new badges',
              defaultValue_one: '{{count}} new badge',
              defaultValue_other: '{{count}} new badges',
            });
    Toast.show({
      type: 'success',
      text1: levelText ?? badgeText ?? undefined,
      text2: (levelText && badgeText) ?? undefined,
      props: {
        onPress: () => {
          if (navigationRef.isReady()) navigationRef.navigate('Achievements');
        },
      },
    });
    markSeen({
      ...(level === null ? {} : { level }),
      badges: badges.map(({ badge, tier }) => ({ badge, tier })),
    });
  }, [isAvailable, data, markSeen, queryClient, t]);

  return null;
};

export default AchievementNews;
