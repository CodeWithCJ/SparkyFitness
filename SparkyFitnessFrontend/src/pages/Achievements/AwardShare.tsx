import { useTranslation } from 'react-i18next';
import {
  buildAwardCard,
  todayInZone,
  type AchievementBadge,
  type AchievementsOverview,
} from '@workspace/shared';
import { ShareDialog } from '@/components/share/ShareDialog';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  earnedName,
  earnedTier,
  earnedTitle,
  rankName,
} from './achievementCopy';

/** What is shared: a badge the person has, or the level they are on. */
export type SharedAward = AchievementBadge | 'level';

export function AwardShare({
  award,
  overview,
  onClose,
}: {
  award: SharedAward;
  overview: AchievementsOverview;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { formatDate, timezone } = usePreferences();
  const { level } = overview.level;
  const levelName = t('achievements.level', 'Level {{level}}', { level });
  const isLevel = award === 'level';
  const label = isLevel ? levelName : earnedTitle(t, award);
  return (
    <ShareDialog
      onClose={onClose}
      kind="award"
      fileName={label}
      hiddenFields={isLevel ? ['level'] : []}
      social={{
        kind: 'award',
        id: isLevel ? 'level' : `${award.badge}:${award.tier}`,
        label,
      }}
      build={(context) =>
        buildAwardCard(
          {
            date: formatDate(isLevel ? todayInZone(timezone) : award.earned_on),
            name: isLevel ? levelName : earnedName(t, award),
            detail: isLevel
              ? rankName(t, overview.level.rank)
              : (earnedTier(t, award) ?? (award.year ? `${award.year}` : null)),
            level,
            totalXp: overview.total_xp,
            streakWeeks: overview.streak.weeks,
          },
          context
        )
      }
    />
  );
}
