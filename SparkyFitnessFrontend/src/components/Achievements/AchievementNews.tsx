import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { unseenAchievements } from '@workspace/shared';
import { ToastAction } from '@/components/ui/toast';
import {
  useAchievementsAvailable,
  useAchievementsOverview,
  useMarkAchievementsSeen,
} from '@/hooks/Achievements/useAchievements';
import { toast } from '@/hooks/use-toast';
import { earnedTitle } from '@/pages/Achievements/achievementCopy';

/**
 * One quiet message for a new level or badge, wherever the person is in the
 * app. Marked as seen right away, so no device says it again.
 */
export const AchievementNews = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const available = useAchievementsAvailable();
  const { data } = useAchievementsOverview(available);
  const { mutate: markSeen } = useMarkAchievementsSeen();
  const announced = useRef('');

  useEffect(() => {
    // No data also means the account changed: the next one gets its own news.
    if (!data) {
      announced.current = '';
      return;
    }
    // Other screens read the same data while the feature is off here.
    if (!available) return;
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
        : t('achievements.news.level', 'You reached level {{level}}', {
            level,
          });
    const badgeText =
      badges.length === 0
        ? null
        : badges.length === 1
          ? t('achievements.news.badge', 'New badge: {{name}}', {
              name: earnedTitle(t, badges[0]!),
            })
          : t('achievements.news.badges', {
              count: badges.length,
              defaultValue_one: '{{count}} new badge',
              defaultValue_other: '{{count}} new badges',
            });
    toast({
      title: levelText ?? badgeText ?? undefined,
      description: (levelText && badgeText) ?? undefined,
      action: (
        <ToastAction
          altText={t('achievements.news.view', 'View')}
          onClick={() => navigate('/achievements')}
        >
          {t('achievements.news.view', 'View')}
        </ToastAction>
      ),
    });
    markSeen({
      ...(level === null ? {} : { level }),
      badges: badges.map(({ badge, tier }) => ({ badge, tier })),
    });
  }, [available, data, markSeen, navigate, t]);

  return null;
};
