import React, { useEffect } from 'react';
import { useNowMs } from '../hooks/useDeviceClock';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  Text,
  View,
} from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SocialAvatar from '../components/social/SocialAvatar';
import SocialLoadError from '../components/social/SocialLoadError';
import {
  notificationText,
  relativeTime,
} from '../components/social/socialText';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { socialQueryKeys, useSocialNotifications } from '../hooks/useSocial';
import { useAppLocale } from '../localization';
import * as socialApi from '../services/api/socialApi';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'SocialNotifications'>;

const SocialNotificationsScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const now = useNowMs();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const notifications = useSocialNotifications();
  const header = useScreenHeader({
    title: t('social.notifications', { defaultValue: 'Notifications' }),
    left: { kind: 'back' },
    right: null,
  });

  const items = notifications.data?.pages.flatMap((page) => page.items) ?? [];
  // Rows shown are marked read; they keep their mark until the next visit.
  const unread = items
    .filter((item) => !item.read)
    .map((item) => item.id)
    .join(',');
  useEffect(() => {
    if (!unread) return;
    void socialApi
      .markSocialNotificationsRead(unread.split(','))
      .then(() =>
        queryClient.invalidateQueries({ queryKey: socialQueryKeys.status })
      )
      .catch(() => {
        // The badge stays; the next visit tries again.
      });
  }, [unread, queryClient]);

  return (
    <View className="flex-1 bg-background">
      {header}
      {notifications.isLoading ? (
        <ActivityIndicator className="mt-8" />
      ) : (
        <FlatList
          data={items}
          extraData={now}
          onEndReached={() => {
            if (
              notifications.hasNextPage &&
              !notifications.isFetchingNextPage
            ) {
              void notifications.fetchNextPage();
            }
          }}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{
            padding: 16,
            paddingBottom: insets.bottom + 24,
          }}
          ListHeaderComponent={
            notifications.isError ? (
              <SocialLoadError onRetry={() => void notifications.refetch()} />
            ) : undefined
          }
          ListEmptyComponent={
            notifications.isError ? undefined : (
              <Text className="py-6 text-center text-sm text-text-muted">
                {t('social.empty.notifications', {
                  defaultValue: 'Nothing new.',
                })}
              </Text>
            )
          }
          renderItem={({ item }) => (
            <Pressable
              className="mb-2 flex-row items-center gap-3 rounded-xl bg-surface p-3"
              accessibilityRole="button"
              onPress={() => {
                if (item.post_id) {
                  navigation.navigate('SocialPost', { postId: item.post_id });
                } else if (item.type === 'follow_request') {
                  navigation.navigate('SocialPeople');
                } else {
                  navigation.navigate('SocialProfile', {
                    handle: item.actor.handle,
                  });
                }
              }}
            >
              <SocialAvatar person={item.actor} />
              <View className="flex-1">
                <Text className="text-sm text-text-primary">
                  <Text className="font-semibold">
                    {item.actor.display_name}
                  </Text>{' '}
                  {notificationText(t, item.type)}
                </Text>
                <Text className="text-xs text-text-muted">
                  {relativeTime(t, item.created_at, locale, now)}
                </Text>
              </View>
              {!item.read ? (
                <View className="h-2.5 w-2.5 rounded-full bg-accent-primary" />
              ) : null}
            </Pressable>
          )}
        />
      )}
    </View>
  );
};

export default SocialNotificationsScreen;
