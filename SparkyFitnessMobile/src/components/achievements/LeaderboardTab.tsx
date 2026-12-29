import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Text, View } from 'react-native';
import type {
  AchievementLeaderboardPeriod,
  AchievementsOverview,
} from '@workspace/shared';
import { useAchievementFormat } from '../../hooks/useAchievementFormat';
import {
  useAchievementLeaderboard,
  useJoinAchievementLeaderboard,
  useLeaveAchievementLeaderboard,
} from '../../hooks/useAchievements';
import FormInput from '../FormInput';
import SegmentedControl from '../SegmentedControl';
import Button from '../ui/Button';
import { LoadFailed } from './Section';

const NAME_MAX = 40;

const Join: React.FC = () => {
  const { t } = useTranslation();
  const join = useJoinAchievementLeaderboard();
  const [typed, setTyped] = useState('');
  const name = typed.trim();
  const label = t('achievements.leaderboard.name', {
    defaultValue: 'Name to show',
  });
  const submit = () => {
    if (name && !join.isPending) join.mutate(name);
  };
  return (
    <View className="gap-3 rounded-xl bg-surface p-4 shadow-sm">
      <Text className="text-lg font-semibold text-text-primary">
        {t('achievements.leaderboard.joinTitle', {
          defaultValue: 'Join the leaderboard',
        })}
      </Text>
      <Text className="text-sm text-text-secondary">
        {t('achievements.leaderboard.joinHelp', {
          defaultValue:
            'People on this server who joined see the name you choose, your level, and your XP this week and this month. They never see your diary or what gave you the XP. You can leave at any time.',
        })}
      </Text>
      <Text className="text-sm font-semibold text-text-secondary">{label}</Text>
      <FormInput
        value={typed}
        onChangeText={setTyped}
        maxLength={NAME_MAX}
        accessibilityLabel={label}
        placeholder={t('achievements.leaderboard.namePlaceholder', {
          defaultValue: 'For example, your first name',
        })}
        returnKeyType="done"
        onSubmitEditing={submit}
      />
      <Button onPress={submit} disabled={!name} loading={join.isPending}>
        {t('achievements.leaderboard.join', { defaultValue: 'Join' })}
      </Button>
    </View>
  );
};

const Board: React.FC = () => {
  const { t } = useTranslation();
  const format = useAchievementFormat();
  const [period, setPeriod] = useState<AchievementLeaderboardPeriod>('week');
  const { data, isLoading, refetch } = useAchievementLeaderboard(period);
  const leave = useLeaveAchievementLeaderboard();
  return (
    <View className="gap-3">
      <SegmentedControl<AchievementLeaderboardPeriod>
        segments={[
          {
            key: 'week',
            label: t('achievements.leaderboard.week', {
              defaultValue: 'This week',
            }),
          },
          {
            key: 'month',
            label: t('achievements.leaderboard.month', {
              defaultValue: 'This month',
            }),
          },
        ]}
        activeKey={period}
        onSelect={setPeriod}
      />
      {isLoading ? (
        <ActivityIndicator className="my-8" />
      ) : !data ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <View className="overflow-hidden rounded-xl bg-surface shadow-sm">
          {data.rows.map((row, i) => (
            <View
              key={`${row.display_name}-${i}`}
              accessible
              className={`flex-row items-center gap-3 px-4 py-3 ${
                i > 0 ? 'border-t border-border-subtle' : ''
              } ${row.is_me ? 'bg-raised' : ''}`}
            >
              <Text className="w-9 text-lg font-bold text-text-primary">
                {row.rank}
              </Text>
              <View className="flex-1">
                <Text className="text-base text-text-primary" numberOfLines={1}>
                  {row.is_me
                    ? t('achievements.leaderboard.you', {
                        defaultValue: '{{name}} (you)',
                        name: row.display_name,
                      })
                    : row.display_name}
                </Text>
                <Text className="text-sm text-text-secondary">
                  {t('achievements.level', {
                    defaultValue: 'Level {{level}}',
                    level: row.level,
                  })}
                </Text>
              </View>
              <Text className="text-base font-semibold text-text-primary">
                {t('achievements.xp', {
                  defaultValue: '{{xp}} XP',
                  xp: format.number(row.xp),
                })}
              </Text>
            </View>
          ))}
        </View>
      )}
      <Text className="text-sm text-text-secondary">
        {t('achievements.leaderboard.privacy', {
          defaultValue:
            'Only people on this server who chose to join are listed. Others see your name, level and XP, never your diary.',
        })}
      </Text>
      <Button
        variant="outline"
        loading={leave.isPending}
        onPress={() => leave.mutate()}
      >
        {t('achievements.leaderboard.leave', {
          defaultValue: 'Leave leaderboard',
        })}
      </Button>
    </View>
  );
};

const LeaderboardTab: React.FC<{ overview: AchievementsOverview }> = ({
  overview,
}) => (overview.leaderboard.joined ? <Board /> : <Join />);

export default LeaderboardTab;
