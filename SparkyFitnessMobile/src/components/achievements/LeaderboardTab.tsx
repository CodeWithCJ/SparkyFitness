import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Text, View } from 'react-native';
import {
  SOCIAL_HANDLE_PATTERN,
  type AchievementLeaderboardPeriod,
  type AchievementsOverview,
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

const HANDLE_MAX = 30;

const Join: React.FC<{ socialHandle: string | null }> = ({ socialHandle }) => {
  const { t } = useTranslation();
  const join = useJoinAchievementLeaderboard();
  const [typed, setTyped] = useState('');
  const handle = socialHandle ?? typed.trim().toLowerCase();
  const valid = SOCIAL_HANDLE_PATTERN.test(handle);
  const label = t('achievements.leaderboard.handle', {
    defaultValue: 'Handle',
  });
  const submit = () => {
    if (valid && !join.isPending)
      join.mutate(socialHandle ? undefined : handle);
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
            'People on this server who joined see your handle, your level, and your XP this week and this month. They never see your diary or what gave you the XP. You use the same handle in Social, so they can find your Social profile there, as your privacy settings allow. You can leave at any time.',
        })}
      </Text>
      {socialHandle ? (
        <Text className="text-sm text-text-primary">
          {t('achievements.leaderboard.yourHandle', {
            defaultValue: 'You will appear as @{{handle}}, your Social handle.',
            handle: socialHandle,
          })}
        </Text>
      ) : (
        <>
          <Text className="text-sm font-semibold text-text-secondary">
            {label}
          </Text>
          <FormInput
            value={typed}
            onChangeText={setTyped}
            maxLength={HANDLE_MAX}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={label}
            returnKeyType="done"
            onSubmitEditing={submit}
          />
          <Text className="text-sm text-text-secondary">
            {t('achievements.leaderboard.handleRules', {
              defaultValue:
                '3 to 30 characters: letters a to z, numbers and _.',
            })}
          </Text>
        </>
      )}
      <Button onPress={submit} disabled={!valid} loading={join.isPending}>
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
              key={row.handle}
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
                        name: `@${row.handle}`,
                      })
                    : `@${row.handle}`}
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
            'Only people on this server who chose to join are listed. Others see your handle, level and XP, never your diary.',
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
}) =>
  overview.leaderboard.joined ? (
    <Board />
  ) : (
    <Join socialHandle={overview.leaderboard.social_handle} />
  );

export default LeaderboardTab;
