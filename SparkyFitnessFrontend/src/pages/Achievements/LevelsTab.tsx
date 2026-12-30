import { useTranslation } from 'react-i18next';
import {
  ACHIEVEMENT_RANKS,
  ACHIEVEMENT_XP_PER_STAR,
  achievementRules,
  xpForLevel,
  type AchievementsOverview,
} from '@workspace/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { rankName, ruleName } from './achievementCopy';
import { useAchievementFormat } from './useAchievementFormat';

export const LevelsTab = ({ overview }: { overview: AchievementsOverview }) => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const rules = achievementRules();
  const { level, rank } = overview.level;
  const upTo = (each: number, max: number) =>
    t('achievements.levels.eachUpTo', '{{each}} each, up to {{max}} a day', {
      each,
      max,
    });
  const earn: [string, string][] = [
    [
      ruleName(t, 'workout'),
      t('achievements.levels.perMinute', '{{xp}} a minute, up to {{max}}', {
        xp: rules.workout.xpPerMinute,
        max: rules.workout.maxXp,
      }),
    ],
    [
      ruleName(t, 'record'),
      upTo(rules.record.xp, rules.record.xp * rules.record.maxPerDay),
    ],
    [
      ruleName(t, 'steps'),
      t('achievements.levels.steps', '{{full}}, or {{half}} at halfway', {
        full: rules.steps.fullXp,
        half: rules.steps.halfXp,
      }),
    ],
    [ruleName(t, 'food'), `${rules.foodLogged}`],
    [ruleName(t, 'protein'), `${rules.protein}`],
    [ruleName(t, 'sleep'), `${rules.sleep.xp}`],
    [ruleName(t, 'water'), `${rules.water}`],
    [
      t('achievements.levels.wellbeing', 'Routines, mood and mindfulness'),
      upTo(rules.wellbeing, rules.wellbeing * 3),
    ],
    [
      t('achievements.today.quests', 'Weekly quests'),
      t('achievements.levels.quests', '{{low}} or {{high}} a quest', {
        low: rules.week.personalXp,
        high: rules.week.activeDaysXp,
      }),
    ],
  ];
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="font-semibold">
          {t('achievements.levels.title', 'The climb to level 50')}
        </h2>
        <Card>
          <CardContent className="p-0">
            <ul className="divide-y">
              {ACHIEVEMENT_RANKS.map((r) => (
                <li
                  key={r.id}
                  className={cn(
                    'grid grid-cols-[3rem_1fr_auto] items-center gap-3 px-4 py-3',
                    r.id === rank && 'bg-primary/10'
                  )}
                >
                  <span className="text-2xl font-bold tabular-nums">
                    {r.fromLevel}
                  </span>
                  <div>
                    <p className="font-medium">{rankName(t, r.id)}</p>
                    <p className="text-sm text-muted-foreground tabular-nums">
                      {t('achievements.xp', '{{xp}} XP', {
                        xp: format.number(xpForLevel(r.fromLevel)),
                      })}
                    </p>
                  </div>
                  {r.id === rank ? (
                    <Badge>
                      {t('achievements.levels.here', 'You are here')}
                    </Badge>
                  ) : (
                    r.fromLevel < level && (
                      <span className="text-sm text-muted-foreground">
                        {t('achievements.levels.reached', 'Reached')}
                      </span>
                    )
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <p className="text-sm text-muted-foreground">
          {t(
            'achievements.levels.stars',
            'After level 50 you earn a star for every {{xp}} XP.',
            { xp: format.number(ACHIEVEMENT_XP_PER_STAR) }
          )}
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">
          {t('achievements.levels.howTitle', 'How you earn XP')}
        </h2>
        <Card>
          <CardContent className="px-4 py-1">
            <dl className="divide-y">
              {earn.map(([name, xp]) => (
                <div key={name} className="flex justify-between gap-4 py-2.5">
                  <dt>{name}</dt>
                  <dd className="text-end font-semibold tabular-nums">{xp}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
        <p className="text-sm text-muted-foreground">
          {t(
            'achievements.levels.limits',
            'A day earns at most {{limit}} XP, weekly quests not included. Weight loss, eating less and fasting longer never earn XP, and missing a day never takes XP away.',
            { limit: rules.dailyCap }
          )}
        </p>
      </section>
    </div>
  );
};
