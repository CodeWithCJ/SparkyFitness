import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useCSSVariable } from 'uniwind';
import type { SocialComment } from '@workspace/shared';
import Button from '../components/ui/Button';
import PostCard from '../components/social/PostCard';
import SocialAvatar from '../components/social/SocialAvatar';
import { relativeTime } from '../components/social/socialText';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useSocialComments,
  useSocialMutation,
  useSocialPost,
  useSocialStatus,
} from '../hooks/useSocial';
import { useAppLocale } from '../localization';
import * as socialApi from '../services/api/socialApi';
import { newUuid } from '../utils/ids';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'SocialPost'>;

const SocialPostScreen: React.FC<Props> = ({ navigation, route }) => {
  const { postId } = route.params;
  const { t } = useTranslation();
  const locale = useAppLocale();
  const insets = useSafeAreaInsets();
  const [muted] = useCSSVariable(['--color-text-muted']) as [string];
  const { status } = useSocialStatus();
  const post = useSocialPost(postId);
  const comments = useSocialComments(postId);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<SocialComment | null>(null);
  // Kept until the comment is accepted, so a retry is not a second comment.
  const [clientId, setClientId] = useState(newUuid);
  const send = useSocialMutation(
    () =>
      socialApi.addSocialComment(postId, {
        client_id: clientId,
        body: text.trim(),
        parent_id: replyTo?.id,
      }),
    () => {
      Keyboard.dismiss();
      setText('');
      setReplyTo(null);
      setClientId(newUuid());
    }
  );
  const remove = useSocialMutation(socialApi.deleteSocialComment);
  const header = useScreenHeader({
    title: t('social.comments', { defaultValue: 'Comments' }),
    left: { kind: 'back' },
    right: null,
  });

  const items = comments.data?.items ?? [];
  const roots = items.filter((c) => !c.parent_id);
  const ordered = roots.flatMap((root) => [
    root,
    ...items.filter((c) => c.parent_id === root.id),
  ]);

  const confirmDelete = (comment: SocialComment) =>
    Alert.alert(t('common.delete', { defaultValue: 'Delete' }), comment.body, [
      {
        text: t('common.cancel', { defaultValue: 'Cancel' }),
        style: 'cancel',
      },
      {
        text: t('common.delete', { defaultValue: 'Delete' }),
        style: 'destructive',
        onPress: () => remove.mutate(comment.id),
      },
    ]);

  return (
    <View className="flex-1 bg-background">
      {header}
      <KeyboardAwareScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 24,
        }}
        keyboardShouldPersistTaps="handled"
        bottomOffset={24}
      >
        {post.isLoading ? <ActivityIndicator /> : null}
        {post.isError ? (
          <Text className="text-center text-sm text-text-muted">
            {t('social.unavailable', {
              defaultValue: "This post isn't available.",
            })}
          </Text>
        ) : null}
        {post.data ? (
          <>
            <PostCard
              post={post.data}
              hideNutrition={status?.profile?.hide_nutrition}
              onAuthor={(handle) =>
                navigation.navigate('SocialProfile', { handle })
              }
              onRepost={() =>
                navigation.navigate('SocialComposer', { repostOf: postId })
              }
              onDeleted={() => navigation.goBack()}
            />
            {ordered.map((comment) => (
              <View
                key={comment.id}
                className={`mb-3 flex-row gap-2 ${comment.parent_id ? 'ml-10' : ''}`}
              >
                <SocialAvatar person={comment.author} />
                <View className="flex-1">
                  <View className="rounded-xl bg-surface px-3 py-2">
                    <Text className="text-sm font-semibold text-text-primary">
                      {comment.author.display_name}
                    </Text>
                    <Text className="text-sm text-text-primary">
                      {comment.body}
                    </Text>
                  </View>
                  <View className="mt-1 flex-row gap-4 px-1">
                    <Text className="text-xs text-text-muted">
                      {relativeTime(t, comment.created_at, locale)}
                    </Text>
                    {!comment.parent_id ? (
                      <Pressable
                        hitSlop={12}
                        onPress={() => setReplyTo(comment)}
                      >
                        <Text className="text-xs font-semibold text-text-secondary">
                          {t('social.reply', { defaultValue: 'Reply' })}
                        </Text>
                      </Pressable>
                    ) : null}
                    {comment.is_yours || post.data.is_yours ? (
                      <Pressable
                        hitSlop={12}
                        onPress={() => confirmDelete(comment)}
                      >
                        <Text className="text-xs font-semibold text-text-secondary">
                          {t('common.delete', { defaultValue: 'Delete' })}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </View>
            ))}
            {replyTo ? (
              <Pressable hitSlop={8} onPress={() => setReplyTo(null)}>
                <Text className="mb-1 text-xs text-text-muted">
                  ✕ {t('social.reply', { defaultValue: 'Reply' })}:{' '}
                  {replyTo.author.display_name}
                </Text>
              </Pressable>
            ) : null}
            <View className="flex-row items-end gap-2">
              <TextInput
                className="max-h-28 flex-1 rounded-xl border border-border-subtle bg-surface px-3 py-3 text-base text-text-primary"
                value={text}
                onChangeText={setText}
                multiline
                maxLength={1000}
                placeholder={t('social.writeComment', {
                  defaultValue: 'Write a comment',
                })}
                placeholderTextColor={muted}
                testID="social-comment-input"
              />
              <Button
                disabled={!text.trim()}
                loading={send.isPending}
                onPress={() => send.mutate(undefined)}
              >
                {t('social.send', { defaultValue: 'Send' })}
              </Button>
            </View>
          </>
        ) : null}
      </KeyboardAwareScrollView>
    </View>
  );
};

export default SocialPostScreen;
