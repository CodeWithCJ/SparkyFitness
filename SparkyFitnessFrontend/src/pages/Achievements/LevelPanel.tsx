import { useTranslation } from 'react-i18next';
import { Check, Flame, Share2 } from 'lucide-react';
import {
  achievementLevelFraction,
  achievementRules,
  addDays,
  type AchievementsOverview,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ScoreRing } from '@/components/ui/score-ring';
import { usePreferences } from '@/contexts/PreferencesContext';
import { cn } from '@/lib/utils';
import { rankName } from './achievementCopy';
import { useAchievementFormat } from './useAchievementFormat';

export const LEVEL_COLOR = '#2F6BEA';

/** The level, and how far the next one is. */
export const LevelCard = ({
  overview,
  onShare,
}: {
  overview: AchievementsOverview;
  onShare: () => void;
}) => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const { level, total_xp } = overview;
  const missing = format.number(level.nextXp - total_xp);
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center gap-4">
          <ScoreRing
            value={achievementLevelFraction(overview) * 100}
            center={level.level}
            color={LEVEL_COLOR}
            ariaLabel={t('achievements.level', 'Level {{level}}', {
              level: level.level,
            })}
          />
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-bold">{rankName(t, level.rank)}</p>
            <p className="text-sm text-muted-foreground tabular-nums">
              {t('achievements.totalXp', '{{xp}} XP in total', {
                xp: format.number(total_xp),
              })}
            </p>
            {level.stars > 0 && (
              <p className="text-sm tabular-nums">
                {t('achievements.stars', {
                  count: level.stars,
                  defaultValue_one: '{{count}} star',
                  defaultValue_other: '{{count}} stars',
                })}
              </p>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={onShare}
            aria-label={t('achievements.shareLevel', 'Share your level')}
          >
            <Share2 className="h-4 w-4" />
          </Button>
        </div>
        <p className="text-sm text-muted-foreground tabular-nums">
          {level.level < 50
            ? t('achievements.toNextLevel', '{{xp}} XP to level {{level}}', {
                xp: missing,
                level: level.level + 1,
              })
            : t('achievements.toNextStar', '{{xp}} XP to the next star', {
                xp: missing,
              })}
        </p>
      </CardContent>
    </Card>
  );
};

/** Weeks in a row with enough active days, and this week's days. */
export const StreakCard = ({
  overview,
}: {
  overview: AchievementsOverview;
}) => {
  const { t, i18n } = useTranslation();
  const { formatDate } = usePreferences();
  const { streak, week } = overview;
  const goal = achievementRules().week.activeDays;
  const missing = goal - week.active_days;
  const weekday = new Intl.DateTimeFormat(i18n.language, {
    weekday: 'short',
    timeZone: 'UTC',
  });
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <Flame className="h-5 w-5" aria-hidden />
          </span>
          <div>
            <p className="text-2xl font-bold tabular-nums">
              {t('achievements.streak.weeks', {
                count: streak.weeks,
                defaultValue_one: '{{count}} week',
                defaultValue_other: '{{count}} weeks',
              })}
            </p>
            <p className="text-sm text-muted-foreground">
              {t('achievements.streak.label', 'active in a row')}
            </p>
          </div>
        </div>
        <ol className="grid grid-cols-7 gap-1.5 text-center text-xs text-muted-foreground">
          {Array.from({ length: 7 }, (_, i) => {
            const day = addDays(week.week_start, i);
            const active = week.active_on.includes(day);
            return (
              <li key={day}>
                <span
                  className={cn(
                    'mb-1 grid h-8 place-items-center rounded-md',
                    active ? 'bg-primary text-primary-foreground' : 'bg-muted'
                  )}
                >
                  {active && <Check className="h-4 w-4" aria-hidden />}
                </span>
                <span aria-hidden>
                  {weekday.format(new Date(`${day}T00:00:00Z`))}
                </span>
                <span className="sr-only">
                  {active
                    ? t('achievements.streak.dayActive', '{{day}}: active', {
                        day: formatDate(day),
                      })
                    : t('achievements.streak.dayOpen', '{{day}}: not active', {
                        day: formatDate(day),
                      })}
                </span>
              </li>
            );
          })}
        </ol>
        <p className="text-sm text-muted-foreground">
          {missing > 0
            ? t('achievements.streak.missing', {
                count: missing,
                defaultValue_one:
                  '{{count}} more active day makes this an active week.',
                defaultValue_other:
                  '{{count}} more active days make this an active week.',
              })
            : t(
                'achievements.streak.done',
                'This is an active week. Rest days are part of it.'
              )}{' '}
          {streak.passes > 0 &&
            t('achievements.streak.passes', {
              count: streak.passes,
              defaultValue_one:
                'You have {{count}} rest week saved for illness or holidays.',
              defaultValue_other:
                'You have {{count}} rest weeks saved for illness or holidays.',
            })}
        </p>
      </CardContent>
    </Card>
  );
};
