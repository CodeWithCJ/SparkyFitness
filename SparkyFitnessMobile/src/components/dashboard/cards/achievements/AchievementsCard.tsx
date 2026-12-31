import {
  achievementLevelForXp,
  type AchievementsOverview,
} from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  useAchievements,
  useAchievementsStatus,
} from '../../../../hooks/useAchievements';
import { formatLocalizedNumber } from '../../../../localization';
import { rankName } from '../../../../utils/achievementCopy';
import Icon from '../../../Icon';
import LevelRing from '../../../achievements/LevelRing';
import type { DashboardCardProps } from '../defineDashboardCard';

export default function AchievementsCard({ onPress }: DashboardCardProps) {
  const { isAvailable } = useAchievementsStatus();
  const { data } = useAchievements({ enabled: isAvailable, poll: true });
  if (!isAvailable || !data) return null;

  return (
    <AchievementsCardContent
      overview={data}
      todayXp={data.today.xp + data.today.quest_xp}
      completedQuests={
        data.week.quests.filter((quest) => quest.completedOn !== null).length
      }
      totalQuests={data.week.quests.length}
      activeWeeks={data.streak.weeks}
      onPress={onPress}
    />
  );
}

export function Sample() {
  const totalXp = 380;
  return (
    <AchievementsCardContent
      overview={{ level: achievementLevelForXp(totalXp), total_xp: totalXp }}
      todayXp={28}
      completedQuests={2}
      totalQuests={3}
      activeWeeks={3}
    />
  );
}

function AchievementsCardContent({
  overview,
  todayXp,
  completedQuests,
  totalQuests,
  activeWeeks,
  onPress,
}: {
  overview: Pick<AchievementsOverview, 'level' | 'total_xp'>;
  todayXp: number;
  completedQuests: number;
  totalQuests: number;
  activeWeeks: number;
  onPress?: () => void;
}) {
  const { t } = useTranslation();
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];
  return (
    <Pressable
      className="mb-3 rounded-xl bg-surface p-4 shadow-sm"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      testID="achievements-card"
    >
      <View className="mb-2 flex-row items-center justify-between">
        <Text className="text-md font-bold text-text-secondary">
          {t('achievements.title', { defaultValue: 'Achievements' })}
        </Text>
        <Icon name="chevron-forward" size={14} color={accent} />
      </View>
      <View className="flex-row items-center gap-4">
        <LevelRing overview={overview} size={72} />
        <View className="flex-1">
          <Text className="text-lg font-semibold text-text-primary">
            {rankName(t, overview.level.rank)}
          </Text>
          <Text className="text-sm text-text-primary">
            {t('achievements.card.today', {
              defaultValue: '{{xp}} XP today',
              xp: formatLocalizedNumber(todayXp, { maximumFractionDigits: 1 }),
            })}
          </Text>
          {totalQuests > 0 ? (
            <Text className="text-sm text-text-secondary">
              {t('achievements.card.quests', {
                defaultValue: '{{done}} of {{total}} weekly quests',
                done: completedQuests,
                total: totalQuests,
              })}
            </Text>
          ) : null}
          {activeWeeks > 0 ? (
            <Text className="text-sm text-text-secondary">
              {t('achievements.card.streak', {
                count: activeWeeks,
                defaultValue: '{{count}} active weeks in a row',
                defaultValue_one: '{{count}} active week',
                defaultValue_other: '{{count}} active weeks in a row',
              })}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}
