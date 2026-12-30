import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Award } from 'lucide-react';
import {
  achievementLevelFraction,
  type AchievementsOverview,
} from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ScoreRing } from '@/components/ui/score-ring';
import { rankName } from '@/pages/Achievements/achievementCopy';
import { LEVEL_COLOR } from '@/pages/Achievements/LevelPanel';
import { useAchievementFormat } from '@/pages/Achievements/useAchievementFormat';

/** Level, today's XP and this week on the Diary; the whole card opens the page. */
const AchievementsCard = ({ overview }: { overview: AchievementsOverview }) => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const { level, today, week, streak } = overview;
  const done = week.quests.filter((q) => q.completedOn !== null).length;
  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center text-base dark:text-slate-300">
          <Award className="mr-2 h-4 w-4" aria-hidden />
          {t('achievements.title', 'Achievements')}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-3 dark:text-slate-300">
        <Link
          to="/achievements"
          className="flex items-center gap-4 rounded p-1 hover:bg-accent/50"
        >
          <ScoreRing
            size={76}
            strokeWidth={7}
            value={achievementLevelFraction(overview) * 100}
            center={level.level}
            color={LEVEL_COLOR}
            ariaLabel={t('achievements.level', 'Level {{level}}', {
              level: level.level,
            })}
          />
          <span className="min-w-0 space-y-0.5 text-sm">
            <span className="block text-lg font-semibold">
              {rankName(t, level.rank)}
            </span>
            <span className="block tabular-nums">
              {t('achievements.card.today', '{{xp}} XP today', {
                xp: format.number(today.xp + today.quest_xp),
              })}
            </span>
            {week.quests.length > 0 && (
              <span className="block text-muted-foreground tabular-nums">
                {t(
                  'achievements.card.quests',
                  '{{done}} of {{total}} weekly quests',
                  { done, total: week.quests.length }
                )}
              </span>
            )}
            {streak.weeks > 0 && (
              <span className="block text-muted-foreground tabular-nums">
                {t('achievements.card.streak', {
                  count: streak.weeks,
                  defaultValue_one: '{{count}} active week',
                  defaultValue_other: '{{count}} active weeks in a row',
                })}
              </span>
            )}
          </span>
        </Link>
      </CardContent>
    </Card>
  );
};

export default AchievementsCard;
