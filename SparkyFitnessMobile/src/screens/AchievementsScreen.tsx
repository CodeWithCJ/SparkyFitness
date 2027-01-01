import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { AchievementBadge } from '@workspace/shared';
import BadgesTab from '../components/achievements/BadgesTab';
import EventsTab from '../components/achievements/EventsTab';
import LeaderboardTab from '../components/achievements/LeaderboardTab';
import { LevelPanel, StreakPanel } from '../components/achievements/LevelPanel';
import LevelsTab from '../components/achievements/LevelsTab';
import { LoadFailed } from '../components/achievements/Section';
import TodayTab from '../components/achievements/TodayTab';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import ServerGate from '../components/ServerGate';
import StatusView from '../components/StatusView';
import { achievementsQueryKeyRoot } from '../hooks/queryKeys';
import {
  useAchievements,
  useAchievementsStatus,
} from '../hooks/useAchievements';
import { useRefetchOnFocus } from '../hooks/useRefetchOnFocus';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import type { RootStackScreenProps } from '../types/navigation';

type Tab = 'today' | 'badges' | 'events' | 'levels' | 'leaderboard';

/** XP, level, badges, events and the leaderboard. */
const AchievementsScreen: React.FC<RootStackScreenProps<'Achievements'>> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const barPadding = useActiveWorkoutBarPadding('stack');
  const queryClient = useQueryClient();
  const status = useAchievementsStatus();
  const { data, isLoading, refetch } = useAchievements({
    enabled: status.isAvailable,
    poll: true,
  });
  const [tab, setTab] = useState<Tab>('today');
  const [refreshing, setRefreshing] = useState(false);
  const refreshAll = () =>
    queryClient.invalidateQueries({ queryKey: achievementsQueryKeyRoot });
  useRefetchOnFocus(() => void refreshAll(), true);
  const header = useScreenHeader({
    title: t('achievements.title', { defaultValue: 'Achievements' }),
    left: { kind: 'back' },
  });

  const tabs: [Tab, string][] = [
    ['today', t('achievements.tabs.today', { defaultValue: 'Today' })],
    ['badges', t('achievements.tabs.badges', { defaultValue: 'Badges' })],
    ['events', t('achievements.tabs.events', { defaultValue: 'Events' })],
    ['levels', t('achievements.tabs.levels', { defaultValue: 'Levels' })],
    [
      'leaderboard',
      t('achievements.tabs.leaderboard', { defaultValue: 'Leaderboard' }),
    ],
  ];

  let body: React.ReactNode;
  if (status.isLoading || isLoading) {
    body = <ActivityIndicator className="mt-8" />;
  } else if (status.isOn && status.isError && !status.isAvailable) {
    body = <LoadFailed onRetry={() => void status.refetch()} />;
  } else if (!status.isAvailable) {
    body = (
      <StatusView
        icon="medal"
        iconTone="muted"
        title={t('achievements.unavailableTitle', {
          defaultValue: 'Achievements are off',
        })}
        subtitle={
          status.isOn
            ? t('achievements.unavailableServer', {
                defaultValue:
                  'They are turned off on your server, or it needs an update. Ask your server admin.',
              })
            : t('achievements.unavailableFeature', {
                defaultValue: 'You turned them off in Settings → Features.',
              })
        }
        action={
          status.isOn
            ? undefined
            : {
                label: t('achievements.openFeatures', {
                  defaultValue: 'Open Features',
                }),
                onPress: () => navigation.navigate('FeatureSettings'),
              }
        }
      />
    );
  } else if (!data) {
    body = <LoadFailed onRetry={() => void refetch()} />;
  } else {
    const share = (award: AchievementBadge | 'level') =>
      navigation.navigate('ShareCard', {
        request: { kind: 'award', award, overview: data },
      });
    body = (
      <>
        <LevelPanel overview={data} onShare={() => share('level')} />
        <StreakPanel overview={data} />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="mb-4"
          // Otherwise the row stretches to fill a tab with little content.
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ gap: 8 }}
          accessibilityRole="tablist"
        >
          {tabs.map(([key, label]) => {
            const selected = key === tab;
            return (
              <Pressable
                key={key}
                className={`min-h-11 justify-center rounded-full px-4 ${
                  selected ? 'bg-accent-fill' : 'bg-raised'
                }`}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => setTab(key)}
              >
                <Text
                  className={`text-sm font-semibold ${
                    selected ? 'text-white' : 'text-text-primary'
                  }`}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {tab === 'today' ? <TodayTab overview={data} /> : null}
        {tab === 'badges' ? (
          <BadgesTab overview={data} onShare={share} />
        ) : null}
        {tab === 'events' ? <EventsTab today={data.today.day} /> : null}
        {tab === 'levels' ? <LevelsTab overview={data} /> : null}
        {tab === 'leaderboard' ? <LeaderboardTab overview={data} /> : null}
      </>
    );
  }

  return (
    <View className="flex-1 bg-background">
      {header}
      <ServerGate offlineCapable>
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: insets.bottom + 24 + barPadding,
            flexGrow: 1,
          }}
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior={
            usesNativeHeader ? 'automatic' : undefined
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void refreshAll().finally(() => setRefreshing(false));
              }}
            />
          }
        >
          {body}
        </ScrollView>
      </ServerGate>
    </View>
  );
};

export default AchievementsScreen;
