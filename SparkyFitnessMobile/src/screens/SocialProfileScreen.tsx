import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SocialProfile } from '@workspace/shared';
import SegmentedControl from '../components/SegmentedControl';
import Button from '../components/ui/Button';
import SocialLoadError from '../components/social/SocialLoadError';
import PostCard from '../components/social/PostCard';
import EditProfileForm from '../components/social/EditProfileForm';
import SocialAvatar from '../components/social/SocialAvatar';
import ReportSheet from '../components/social/ReportSheet';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useSocialFeed,
  useSocialMutation,
  useSocialProfile,
  useSocialStatus,
} from '../hooks/useSocial';
import * as socialApi from '../services/api/socialApi';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'SocialProfile'>;

const ProfileHeader: React.FC<{
  profile: SocialProfile;
  onLeft: () => void;
  onEdit: () => void;
}> = ({ profile, onLeft, onEdit }) => {
  const { t } = useTranslation();
  const follow = useSocialMutation(() =>
    profile.following === 'none'
      ? socialApi.followPerson(profile.user_id)
      : socialApi.unfollowPerson(profile.user_id)
  );
  const block = useSocialMutation(
    () => socialApi.setPersonBlocked(profile.user_id, 'block', true),
    onLeft
  );
  const mute = useSocialMutation(() =>
    socialApi.setPersonBlocked(profile.user_id, 'mute', true)
  );
  const leave = useSocialMutation(socialApi.leaveSocial, onLeft);
  const [reporting, setReporting] = useState(false);
  const cancel = {
    text: t('common.cancel', { defaultValue: 'Cancel' }),
    style: 'cancel' as const,
  };

  const confirmLeave = () =>
    Alert.alert(
      t('social.leave.title', { defaultValue: 'Leave Social?' }),
      t('social.leave.description', {
        defaultValue:
          'Your profile, posts, photos, comments and followers are deleted. Your diary is not changed.',
      }),
      [
        cancel,
        {
          text: t('social.leave.button', { defaultValue: 'Leave' }),
          style: 'destructive',
          onPress: () => leave.mutate(undefined),
        },
      ]
    );
  const confirmBlock = () =>
    Alert.alert(
      t('social.blockAction', { defaultValue: 'Block' }),
      profile.display_name,
      [
        cancel,
        {
          text: t('social.blockAction', { defaultValue: 'Block' }),
          style: 'destructive',
          onPress: () => block.mutate(undefined),
        },
      ]
    );

  const followLabel = {
    none: t('social.follow', { defaultValue: 'Follow' }),
    pending: t('social.requested', { defaultValue: 'Requested' }),
    accepted: t('social.unfollow', { defaultValue: 'Unfollow' }),
  }[profile.following];
  const textButton = (label: string, onPress: () => void) => (
    <Pressable
      className="min-h-11 justify-center px-2"
      accessibilityRole="button"
      onPress={onPress}
    >
      <Text className="text-sm font-medium text-text-secondary">{label}</Text>
    </Pressable>
  );

  return (
    <View className="mb-3 rounded-xl bg-surface p-4">
      <View className="flex-row items-center gap-3">
        <SocialAvatar person={profile} large />
        <View className="flex-1">
          <Text className="text-lg font-semibold text-text-primary">
            {profile.display_name}
          </Text>
          <Text className="text-sm text-text-muted">@{profile.handle}</Text>
        </View>
      </View>
      {profile.bio ? (
        <Text className="mt-3 text-sm text-text-primary">{profile.bio}</Text>
      ) : null}
      <Text className="mt-3 text-sm text-text-secondary">
        {[
          t('social.postCount', {
            count: profile.post_count,
            defaultValue: '{{count}} Posts',
            defaultValue_one: '{{count}} Post',
            defaultValue_other: '{{count}} Posts',
          }),
          t('social.followerCount', {
            count: profile.follower_count,
            defaultValue: '{{count}} Followers',
            defaultValue_one: '{{count}} Follower',
            defaultValue_other: '{{count}} Followers',
          }),
          t('social.followingCount', {
            count: profile.following_count,
            defaultValue: '{{count}} Following',
            defaultValue_one: '{{count}} Following',
            defaultValue_other: '{{count}} Following',
          }),
        ].join(' · ')}
      </Text>
      {profile.is_you ? (
        <View className="mt-2 flex-row items-center gap-2">
          {textButton(
            t('social.profile.edit', { defaultValue: 'Edit profile' }),
            onEdit
          )}
          {textButton(
            t('social.leave.action', { defaultValue: 'Leave Social' }),
            confirmLeave
          )}
        </View>
      ) : (
        <View className="mt-3 flex-row flex-wrap items-center gap-2">
          <Button
            variant={profile.following === 'none' ? 'primary' : 'secondary'}
            loading={follow.isPending}
            onPress={() => follow.mutate(undefined)}
          >
            {followLabel}
          </Button>
          {textButton(t('social.mute', { defaultValue: 'Mute' }), () =>
            mute.mutate(undefined)
          )}
          {textButton(
            t('social.blockAction', { defaultValue: 'Block' }),
            confirmBlock
          )}
          {textButton(
            t('social.report.title', { defaultValue: 'Report' }),
            () => setReporting(true)
          )}
        </View>
      )}
      {reporting ? (
        <ReportSheet
          target={{ user_id: profile.user_id }}
          onClose={() => setReporting(false)}
        />
      ) : null}
    </View>
  );
};

const SocialProfileScreen: React.FC<Props> = ({ navigation, route }) => {
  const { handle } = route.params;
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { status } = useSocialStatus();
  const profile = useSocialProfile(handle);
  const [editing, setEditing] = useState(false);
  const [list, setList] = useState<'author' | 'liked' | 'commented'>('author');
  const scope = profile.data?.is_you ? list : 'author';
  const feed = useSocialFeed(
    scope,
    scope === 'author' ? profile.data?.user_id : undefined,
    !!profile.data?.user_id
  );
  const header = useScreenHeader({
    title: `@${handle}`,
    left: { kind: 'back' },
    right: null,
  });
  const posts = feed.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <View className="flex-1 bg-background">
      {header}
      {profile.data ? (
        <FlatList
          data={posts}
          keyExtractor={(post) => post.id}
          contentContainerStyle={{
            padding: 16,
            paddingBottom: insets.bottom + 24,
          }}
          onEndReached={() => {
            if (feed.hasNextPage && !feed.isFetchingNextPage) {
              void feed.fetchNextPage();
            }
          }}
          ListHeaderComponent={
            <>
              {editing && profile.data.is_you && status?.profile ? (
                <EditProfileForm
                  profile={status.profile}
                  onCancel={() => setEditing(false)}
                  onSaved={(saved) => {
                    setEditing(false);
                    // The screen is addressed by the handle.
                    navigation.setParams({ handle: saved.handle });
                  }}
                />
              ) : (
                <ProfileHeader
                  profile={profile.data}
                  onLeft={() => navigation.goBack()}
                  onEdit={() => setEditing(true)}
                />
              )}
              {profile.data.is_you ? (
                <View className="mb-3 gap-2">
                  <SegmentedControl
                    segments={[
                      {
                        key: 'author',
                        label: t('social.posts', { defaultValue: 'Posts' }),
                      },
                      {
                        key: 'liked',
                        label: t('social.liked', { defaultValue: 'Liked' }),
                      },
                      {
                        key: 'commented',
                        label: t('social.commented', {
                          defaultValue: 'Commented',
                        }),
                      },
                    ]}
                    activeKey={list}
                    onSelect={setList}
                  />
                  {list !== 'author' ? (
                    <Text className="text-center text-xs text-text-muted">
                      {t('social.onlyYouList', {
                        defaultValue: 'Only you can see this list.',
                      })}
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </>
          }
          ListEmptyComponent={
            feed.isError ? (
              <SocialLoadError onRetry={() => void feed.refetch()} />
            ) : feed.isLoading ? (
              <ActivityIndicator className="mt-4" />
            ) : (
              <Text className="p-4 text-center text-sm text-text-muted">
                {
                  {
                    author: t('social.noPosts', {
                      defaultValue: 'No posts to show.',
                    }),
                    liked: t('social.noLiked', {
                      defaultValue: 'Posts you like appear here.',
                    }),
                    commented: t('social.noCommented', {
                      defaultValue: 'Posts you comment on appear here.',
                    }),
                  }[scope]
                }
              </Text>
            )
          }
          renderItem={({ item }) => (
            <PostCard
              post={item}
              hideNutrition={status?.profile?.hide_nutrition}
              onOpen={() =>
                navigation.navigate('SocialPost', { postId: item.id })
              }
              onAuthor={(handle) =>
                navigation.push('SocialProfile', { handle })
              }
              onRepost={() =>
                navigation.navigate('SocialComposer', { repostOf: item.id })
              }
              onEdit={() =>
                navigation.navigate('SocialComposer', { editing: item })
              }
            />
          )}
        />
      ) : profile.isError ? (
        <Text className="p-6 text-center text-sm text-text-muted">
          {t('social.profileUnavailable', {
            defaultValue: "This profile isn't available.",
          })}
        </Text>
      ) : (
        <ActivityIndicator className="mt-8" />
      )}
    </View>
  );
};

export default SocialProfileScreen;
