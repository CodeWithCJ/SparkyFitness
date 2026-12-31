import React, { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import Button from '../components/ui/Button';
import Switch from '../components/ui/Switch';
import SegmentedControl from '../components/SegmentedControl';
import StatusView from '../components/StatusView';
import PostCard from '../components/social/PostCard';
import SocialAvatar from '../components/social/SocialAvatar';
import { useRefetchOnFocus } from '../hooks/useRefetchOnFocus';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useSocialFeed,
  useSocialMutation,
  useSocialStatus,
} from '../hooks/useSocial';
import * as socialApi from '../services/api/socialApi';
import { formatLocalizedNumber } from '../localization/i18n';
import type { SocialPost } from '@workspace/shared';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'Social'>;

/** The first visit: nobody can be found until they pick a name and join. */
const JoinForm: React.FC<{
  reportContact: string;
  /** The one already used on the Achievements leaderboard. */
  defaultHandle: string;
}> = ({ reportContact, defaultHandle }) => {
  const { t } = useTranslation();
  const [muted] = useCSSVariable(['--color-text-muted']) as [string];
  const [name, setName] = useState('');
  // Follows the reserved one, which can arrive late, until the person types.
  const [typedHandle, setHandle] = useState<string | null>(null);
  const handle = typedHandle ?? defaultHandle;
  const [accepted, setAccepted] = useState(false);
  const join = useSocialMutation(socialApi.joinSocial);
  const inputClass =
    'mt-1 rounded-lg border border-border-subtle bg-surface px-3 py-3 text-base text-text-primary';
  const ready =
    accepted && name.trim().length > 0 && /^[a-zA-Z0-9_]{3,30}$/.test(handle);
  const rules = [
    t('social.rules.respect', {
      defaultValue: 'Be kind. No harassment or hate.',
    }),
    t('social.rules.content', {
      defaultValue: 'No sexual, violent or illegal content, and no spam.',
    }),
    t('social.rules.health', {
      defaultValue: 'Do not promote unsafe dieting or self-harm.',
    }),
    t('social.rules.privacy', {
      defaultValue: 'Only post pictures of people who agreed to it.',
    }),
  ];
  return (
    <ScrollView
      contentContainerStyle={{ padding: 16 }}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Text className="text-xl font-semibold text-text-primary">
        {t('social.join.title', { defaultValue: 'Join Social' })}
      </Text>
      <Text className="mt-1 text-sm text-text-secondary">
        {t('social.join.description', {
          defaultValue:
            'Share workouts and meals with people on this server. Nobody can find you until you join, and your diary stays private.',
        })}
      </Text>
      <Text className="mt-4 text-sm font-medium text-text-primary">
        {t('social.profile.name', { defaultValue: 'Display name' })}
      </Text>
      <TextInput
        className={inputClass}
        value={name}
        onChangeText={setName}
        maxLength={60}
        testID="social-join-name"
      />
      <Text className="mt-3 text-sm font-medium text-text-primary">
        {t('social.profile.handle', { defaultValue: 'Handle' })}
      </Text>
      <TextInput
        className={inputClass}
        value={handle}
        onChangeText={setHandle}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={30}
        placeholderTextColor={muted}
        testID="social-join-handle"
      />
      <Text className="mt-1 text-xs text-text-muted">
        {t('social.profile.handleHint', {
          defaultValue: '3 to 30 letters, numbers or underscores.',
        })}
      </Text>
      <Text className="mt-5 text-base font-semibold text-text-primary">
        {t('social.rules.title', { defaultValue: 'Community rules' })}
      </Text>
      {rules.map((rule) => (
        <Text key={rule} className="mt-1 text-sm text-text-secondary">
          • {rule}
        </Text>
      ))}
      {reportContact ? (
        <Text className="mt-2 text-sm text-text-muted">
          {t('social.rules.contact', {
            defaultValue: 'Contact for reports: {{contact}}',
            contact: reportContact,
          })}
        </Text>
      ) : null}
      <View className="mt-3 min-h-11 flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-sm text-text-primary">
          {t('social.rules.accept', { defaultValue: 'I accept these rules' })}
        </Text>
        <Switch
          value={accepted}
          onValueChange={setAccepted}
          testID="social-accept-rules"
        />
      </View>
      <Button
        className="mt-3"
        disabled={!ready}
        loading={join.isPending}
        onPress={() => join.mutate({ handle, display_name: name.trim() })}
      >
        {t('social.join.button', { defaultValue: 'Join Social' })}
      </Button>
    </ScrollView>
  );
};

const HeaderLink: React.FC<{
  label: string;
  badge?: number;
  onPress: () => void;
}> = ({ label, badge, onPress }) => (
  <Pressable
    className="min-h-11 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg bg-surface"
    accessibilityRole="button"
    onPress={onPress}
  >
    <Text className="text-sm font-medium text-text-primary">{label}</Text>
    {badge ? (
      <View className="rounded-full bg-accent-primary px-1.5">
        <Text className="text-xs font-semibold text-white">
          {formatLocalizedNumber(badge)}
        </Text>
      </View>
    ) : null}
  </Pressable>
);

const SocialScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { status, isOn, isAvailable, isLoading, isError, refetch } =
    useSocialStatus();
  const profile = status?.profile ?? null;
  const [scope, setScope] = useState<'following' | 'everyone' | 'saved'>(
    'following'
  );
  const feed = useSocialFeed(scope, undefined, isAvailable && !!profile);
  useRefetchOnFocus(() => {
    void refetch();
    if (profile) void feed.refetch();
  }, isOn);

  const compose = (params?: { repostOf?: string; editing?: SocialPost }) =>
    navigation.navigate('SocialComposer', params ?? {});
  const header = useScreenHeader({
    title: t('social.title', { defaultValue: 'Social' }),
    left: { kind: 'back' },
    right: profile
      ? {
          kind: 'icon',
          ionicon: 'add-outline',
          sfSymbol: 'plus',
          role: 'primary',
          accessibilityLabel: t('social.composer.title', {
            defaultValue: 'New post',
          }),
          onPress: () => compose(),
        }
      : null,
  });

  const posts = feed.data?.pages.flatMap((page) => page.items) ?? [];
  const empty = {
    following: t('social.empty.following', {
      defaultValue: 'Nothing here yet. Write a post, or find people to follow.',
    }),
    everyone: t('social.empty.everyone', {
      defaultValue:
        'Only posts shared with Everyone appear here. You choose who sees a post under your name when you write it.',
    }),
    saved: t('social.empty.saved', {
      defaultValue: 'Posts you save appear here.',
    }),
  }[scope];

  let body: React.ReactNode;
  if (isLoading) {
    body = <ActivityIndicator className="mt-8" />;
  } else if (isError && !status) {
    body = (
      <StatusView
        icon="warning"
        title={t('social.feedFailed', {
          defaultValue: 'Could not load posts.',
        })}
        action={{
          label: t('common.retry', { defaultValue: 'Retry' }),
          onPress: () => void refetch(),
          variant: 'primary',
        }}
      />
    );
  } else if (!isAvailable) {
    body = (
      <StatusView
        icon="people"
        iconTone="muted"
        title={t('social.disabled', {
          defaultValue: 'Social is turned off on this server.',
        })}
      />
    );
  } else if (!profile) {
    body = (
      <JoinForm
        reportContact={status?.report_contact ?? ''}
        defaultHandle={status?.reserved_handle ?? ''}
      />
    );
  } else {
    body = (
      <FlatList
        data={posts}
        keyExtractor={(post) => post.id}
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 24,
        }}
        refreshing={feed.isRefetching}
        onRefresh={() => {
          void refetch();
          void feed.refetch();
        }}
        onEndReached={() => {
          if (feed.hasNextPage && !feed.isFetchingNextPage) {
            void feed.fetchNextPage();
          }
        }}
        ListHeaderComponent={
          <View className="mb-3 gap-3">
            <Pressable
              className="flex-row items-center gap-3 rounded-xl bg-surface p-3"
              accessibilityRole="button"
              onPress={() => compose()}
            >
              <SocialAvatar person={profile} />
              <Text className="flex-1 text-sm text-text-muted">
                {t('social.prompt', {
                  defaultValue: 'Share a workout, a meal or a thought',
                })}
              </Text>
            </Pressable>
            <View className="flex-row gap-2">
              <HeaderLink
                label={t('social.people', { defaultValue: 'People' })}
                badge={status?.pending_requests}
                onPress={() => navigation.navigate('SocialPeople')}
              />
              <HeaderLink
                label={t('social.notifications', {
                  defaultValue: 'Notifications',
                })}
                badge={status?.unread_notifications}
                onPress={() => navigation.navigate('SocialNotifications')}
              />
              <HeaderLink
                label={t('social.yourProfile', {
                  defaultValue: 'Your profile',
                })}
                onPress={() =>
                  navigation.navigate('SocialProfile', {
                    handle: profile.handle,
                  })
                }
              />
            </View>
            <SegmentedControl
              segments={[
                {
                  key: 'following',
                  label: t('social.following', { defaultValue: 'Following' }),
                },
                {
                  key: 'everyone',
                  label: t('social.audience.public', {
                    defaultValue: 'Everyone',
                  }),
                },
                {
                  key: 'saved',
                  label: t('social.saved', { defaultValue: 'Saved' }),
                },
              ]}
              activeKey={scope}
              onSelect={setScope}
            />
          </View>
        }
        ListEmptyComponent={
          feed.isLoading ? (
            <ActivityIndicator className="mt-8" />
          ) : (
            <Text className="py-8 text-center text-sm text-text-muted">
              {feed.isError
                ? t('social.feedFailed', {
                    defaultValue: 'Could not load posts.',
                  })
                : empty}
            </Text>
          )
        }
        renderItem={({ item }) => (
          <PostCard
            post={item}
            hideNutrition={profile.hide_nutrition}
            onOpen={() =>
              navigation.navigate('SocialPost', { postId: item.id })
            }
            onAuthor={(handle) =>
              navigation.navigate('SocialProfile', { handle })
            }
            onRepost={() => compose({ repostOf: item.id })}
            onEdit={() => compose({ editing: item })}
          />
        )}
      />
    );
  }

  return (
    <View className="flex-1 bg-background">
      {header}
      {body}
    </View>
  );
};

export default SocialScreen;
