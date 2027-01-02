import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import {
  ACHIEVEMENT_RANKS,
  ACHIEVEMENT_XP_PER_STAR,
  achievementRules,
  xpForLevel,
  type AchievementsOverview,
} from '@workspace/shared';
import { useAchievementFormat } from '../../hooks/useAchievementFormat';
import { rankName, ruleName } from '../../utils/achievementCopy';
import { Rows, Section } from './Section';

const LevelsTab: React.FC<{ overview: AchievementsOverview }> = ({
  overview,
}) => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const rules = achievementRules();
  const { level, rank } = overview.level;
  const upTo = (each: number, max: number) =>
    t('achievements.levels.eachUpTo', {
      defaultValue: '{{each}} each, up to {{max}} a day',
      each,
      max,
    });
  const earn: [string, string][] = [
    [
      ruleName(t, 'workout'),
      t('achievements.levels.perMinute', {
        defaultValue: '{{xp}} a minute, up to {{max}}',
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
      t('achievements.levels.steps', {
        defaultValue: '{{full}}, or {{half}} at halfway',
        full: rules.steps.fullXp,
        half: rules.steps.halfXp,
      }),
    ],
    [ruleName(t, 'food'), `${rules.foodLogged}`],
    [ruleName(t, 'protein'), `${rules.protein}`],
    [ruleName(t, 'sleep'), `${rules.sleep.xp}`],
    [ruleName(t, 'water'), `${rules.water}`],
    [
      t('achievements.levels.wellbeing', {
        defaultValue: 'Routines, mood and mindfulness',
      }),
      upTo(rules.wellbeing, rules.wellbeing * 3),
    ],
    [
      t('achievements.today.quests', { defaultValue: 'Weekly quests' }),
      t('achievements.levels.quests', {
        defaultValue: '{{low}} or {{high}} a quest',
        low: rules.week.personalXp,
        high: rules.week.activeDaysXp,
      }),
    ],
  ];
  return (
    <>
      <Section
        title={t('achievements.levels.title', {
          defaultValue: 'The climb to level 50',
        })}
        hint={t('achievements.levels.stars', {
          defaultValue: 'After level 50 you earn a star for every {{xp}} XP.',
          xp: format.number(ACHIEVEMENT_XP_PER_STAR),
        })}
      >
        <Rows>
          {ACHIEVEMENT_RANKS.map((r) => (
            <View key={r.id} className="flex-row items-center gap-3 py-3">
              <Text className="w-10 text-xl font-bold text-text-primary">
                {r.fromLevel}
              </Text>
              <View className="flex-1">
                <Text className="text-base text-text-primary">
                  {rankName(t, r.id)}
                </Text>
                <Text className="text-sm text-text-secondary">
                  {t('achievements.xp', {
                    defaultValue: '{{xp}} XP',
                    xp: format.number(xpForLevel(r.fromLevel)),
                  })}
                </Text>
              </View>
              {r.id === rank ? (
                <Text className="text-sm font-semibold text-accent-primary">
                  {t('achievements.levels.here', {
                    defaultValue: 'You are here',
                  })}
                </Text>
              ) : r.fromLevel < level ? (
                <Text className="text-sm text-text-muted">
                  {t('achievements.levels.reached', {
                    defaultValue: 'Reached',
                  })}
                </Text>
              ) : null}
            </View>
          ))}
        </Rows>
      </Section>
      <Section
        title={t('achievements.levels.howTitle', {
          defaultValue: 'How you earn XP',
        })}
      >
        <Rows>
          {earn.map(([name, value]) => (
            <View
              key={name}
              className="flex-row items-center justify-between gap-3 py-3"
            >
              <Text className="flex-1 text-base text-text-primary">{name}</Text>
              <Text className="text-right text-sm text-text-secondary">
                {value}
              </Text>
            </View>
          ))}
        </Rows>
        <Text className="mt-2 text-sm text-text-secondary">
          {t('achievements.levels.limits', {
            defaultValue:
              'A day earns at most {{limit}} XP, weekly quests not included. Weight loss, eating less and fasting longer never earn XP, and missing a day never takes XP away.',
            limit: rules.dailyCap,
          })}
        </Text>
      </Section>
    </>
  );
};

export default LevelsTab;
