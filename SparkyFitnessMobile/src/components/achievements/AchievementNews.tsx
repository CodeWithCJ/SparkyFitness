import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import { unseenAchievements } from '@workspace/shared';
import {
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
  const announced = useRef('');

  useEffect(() => {
    // No data also means the account changed: the next one gets its own news.
    if (!data) {
      announced.current = '';
      return;
    }
    if (!isAvailable) return;
    const { level, badges } = unseenAchievements(data);
    if (level === null && badges.length === 0) return;
    const key = JSON.stringify([
      level,
      badges.map((b) => `${b.badge}:${b.tier}`),
    ]);
    if (announced.current === key) return;
    announced.current = key;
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
  }, [isAvailable, data, markSeen, t]);

  return null;
};

export default AchievementNews;
