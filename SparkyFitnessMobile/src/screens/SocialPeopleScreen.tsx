import React, { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import Button from '../components/ui/Button';
import SegmentedControl from '../components/SegmentedControl';
import SocialAvatar from '../components/social/SocialAvatar';
import SocialLoadError from '../components/social/SocialLoadError';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useSocialMutation, useSocialPeople } from '../hooks/useSocial';
import * as socialApi from '../services/api/socialApi';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'SocialPeople'>;
type Tab =
  'search' | 'requests' | 'followers' | 'following' | 'muted' | 'blocked';

const PersonRow: React.FC<{
  person: socialApi.SocialListPerson;
  tab: Tab;
  onOpen: () => void;
}> = ({ person, tab, onOpen }) => {
  const { t } = useTranslation();
  const follow = useSocialMutation(() =>
    person.following === 'none'
      ? socialApi.followPerson(person.user_id)
      : socialApi.unfollowPerson(person.user_id)
  );
  const accept = useSocialMutation(() =>
    socialApi.acceptFollower(person.user_id)
  );
  const remove = useSocialMutation(() =>
    socialApi.removeFollower(person.user_id)
  );
  const unblock = useSocialMutation(() =>
    socialApi.setPersonBlocked(person.user_id, 'block', false)
  );
  const unmute = useSocialMutation(() =>
    socialApi.setPersonBlocked(person.user_id, 'mute', false)
  );
  const small = (
    label: string,
    onPress: () => void,
    primary: boolean = false
  ) => (
    <Button variant={primary ? 'primary' : 'secondary'} onPress={onPress}>
      {label}
    </Button>
  );

  return (
    <View className="mb-2 flex-row items-center gap-3 rounded-xl bg-surface p-3">
      <Pressable
        className="flex-1 flex-row items-center gap-3"
        accessibilityRole="button"
        disabled={tab === 'blocked'}
        onPress={onOpen}
      >
        <SocialAvatar person={person} />
        <View className="flex-1">
          <Text
            className="text-sm font-semibold text-text-primary"
            numberOfLines={1}
          >
            {person.display_name}
          </Text>
          <Text className="text-xs text-text-muted" numberOfLines={1}>
            @{person.handle}
          </Text>
        </View>
      </Pressable>
      {tab === 'requests' ? (
        <>
          {small(
            t('social.accept', { defaultValue: 'Accept' }),
            () => accept.mutate(undefined),
            true
          )}
          {small(t('social.decline', { defaultValue: 'Decline' }), () =>
            remove.mutate(undefined)
          )}
        </>
      ) : null}
      {tab === 'followers'
        ? small(t('social.removeFollower', { defaultValue: 'Remove' }), () =>
            remove.mutate(undefined)
          )
        : null}
      {tab === 'muted'
        ? small(t('social.unmute', { defaultValue: 'Unmute' }), () =>
            unmute.mutate(undefined)
          )
        : null}
      {tab === 'blocked'
        ? small(t('social.unblock', { defaultValue: 'Unblock' }), () =>
            unblock.mutate(undefined)
          )
        : null}
      {tab === 'search' || tab === 'following'
        ? small(
            person.following === 'none'
              ? t('social.follow', { defaultValue: 'Follow' })
              : person.following === 'pending'
                ? t('social.requested', { defaultValue: 'Requested' })
                : t('social.unfollow', { defaultValue: 'Unfollow' }),
            () => follow.mutate(undefined),
            person.following === 'none'
          )
        : null}
    </View>
  );
};

const SocialPeopleScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [muted] = useCSSVariable(['--color-text-muted']) as [string];
  const [tab, setTab] = useState<Tab>('search');
  const [query, setQuery] = useState('');
  const people = useSocialPeople(tab, tab === 'search' ? query.trim() : '');
  const header = useScreenHeader({
    title: t('social.people', { defaultValue: 'People' }),
    left: { kind: 'back' },
    right: null,
  });
  const empty = {
    search: t('social.empty.search', { defaultValue: 'No one found.' }),
    requests: t('social.empty.requests', {
      defaultValue: 'No follow requests.',
    }),
    followers: t('social.empty.followers', {
      defaultValue: 'No followers yet.',
    }),
    following: t('social.empty.followingList', {
      defaultValue: 'You are not following anyone yet.',
    }),
    muted: t('social.empty.muted', { defaultValue: 'No one is muted.' }),
    blocked: t('social.empty.blocked', { defaultValue: 'No one is blocked.' }),
  }[tab];

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 24,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ minWidth: '100%' }}
          className="mb-3"
        >
          <View className="min-w-full">
            <SegmentedControl
              segments={[
                {
                  key: 'search',
                  label: t('social.findPeople', { defaultValue: 'Find' }),
                },
                {
                  key: 'requests',
                  label: t('social.requests', { defaultValue: 'Requests' }),
                },
                {
                  key: 'followers',
                  label: t('social.followers', { defaultValue: 'Followers' }),
                },
                {
                  key: 'following',
                  label: t('social.following', { defaultValue: 'Following' }),
                },
                {
                  key: 'muted',
                  label: t('social.muted', { defaultValue: 'Muted' }),
                },
                {
                  key: 'blocked',
                  label: t('social.blocked', { defaultValue: 'Blocked' }),
                },
              ]}
              activeKey={tab}
              onSelect={setTab}
            />
          </View>
        </ScrollView>
        {tab === 'search' ? (
          <TextInput
            className="mb-3 rounded-xl bg-surface px-3 py-3 text-base text-text-primary"
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t('social.searchPlaceholder', {
              defaultValue: 'Search by name or handle',
            })}
            placeholderTextColor={muted}
            testID="social-people-search"
          />
        ) : null}
        {people.isError && !people.data ? (
          <SocialLoadError onRetry={() => void people.refetch()} />
        ) : null}
        {(people.data ?? []).map((person) => (
          <PersonRow
            key={person.user_id}
            person={person}
            tab={tab}
            onOpen={() =>
              navigation.navigate('SocialProfile', { handle: person.handle })
            }
          />
        ))}
        {people.data?.length === 0 ? (
          <Text className="py-6 text-center text-sm text-text-muted">
            {empty}
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
};

export default SocialPeopleScreen;
