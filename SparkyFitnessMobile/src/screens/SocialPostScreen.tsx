import React, { useState } from 'react';
import { useNowMs } from '../hooks/useDeviceClock';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import {
  SOCIAL_COMMENT_MAX_LENGTH,
  type SocialComment,
} from '@workspace/shared';
import Button from '../components/ui/Button';
import SocialLoadError from '../components/social/SocialLoadError';
import PostCard from '../components/social/PostCard';
import SocialAvatar from '../components/social/SocialAvatar';
import SocialMarkdown from '../components/social/SocialMarkdown';
import SocialTextField from '../components/social/SocialTextField';
import ReportSheet from '../components/social/ReportSheet';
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
  const now = useNowMs();
  const insets = useSafeAreaInsets();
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
  // The draft is not changed while it is being sent. A changed comment is a new
  // one: the old id would return what was sent first.
  const sending = send.isPending;
  const changeText = (next: string) => {
    setText(next);
    setClientId(newUuid());
  };
  const changeReplyTo = (next: SocialComment | null) => {
    if (sending) return;
    setReplyTo(next);
    setClientId(newUuid());
  };
  const remove = useSocialMutation(socialApi.deleteSocialComment);
  const [reportedId, setReportedId] = useState<string | null>(null);
  const header = useScreenHeader({
    title: t('social.comments', { defaultValue: 'Comments' }),
    left: { kind: 'back' },
    right: null,
  });

  const openProfile = (handle: string) =>
    navigation.navigate('SocialProfile', { handle });
  const items = comments.data?.items ?? [];
  // A reply whose parent the reader cannot see still shows, on its own.
  const ids = new Set(items.map((c) => c.id));
  const isReply = (c: SocialComment) => !!c.parent_id && ids.has(c.parent_id);
  const roots = items.filter((c) => !isReply(c));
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
              onAuthor={openProfile}
              onRepost={() =>
                navigation.navigate('SocialComposer', { repostOf: postId })
              }
              onEdit={() =>
                navigation.navigate('SocialComposer', { editing: post.data })
              }
              onDeleted={() => navigation.goBack()}
            />
            {comments.isError ? (
              <SocialLoadError onRetry={() => void comments.refetch()} />
            ) : null}
            {ordered.map((comment) => (
              <View
                key={comment.id}
                className={`mb-3 flex-row gap-2 ${isReply(comment) ? 'ml-10' : ''}`}
              >
                <SocialAvatar person={comment.author} />
                <View className="flex-1">
                  <View className="rounded-xl bg-surface px-3 py-2">
                    <Text className="text-sm font-semibold text-text-primary">
                      {comment.author.display_name}
                    </Text>
                    <SocialMarkdown
                      text={comment.body}
                      fontSize={14}
                      onMention={openProfile}
                    />
                  </View>
                  <View className="mt-1 flex-row gap-4 px-1">
                    <Text className="text-xs text-text-muted">
                      {relativeTime(t, comment.created_at, locale, now)}
                    </Text>
                    {!comment.parent_id ? (
                      <Pressable
                        hitSlop={12}
                        onPress={() => changeReplyTo(comment)}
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
                    {!comment.is_yours ? (
                      <Pressable
                        hitSlop={12}
                        accessibilityRole="button"
                        onPress={() => setReportedId(comment.id)}
                      >
                        <Text className="text-xs font-semibold text-text-secondary">
                          {t('social.report.title', { defaultValue: 'Report' })}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </View>
            ))}
            {replyTo ? (
              <Pressable hitSlop={8} onPress={() => changeReplyTo(null)}>
                <Text className="mb-1 text-xs text-text-muted">
                  ✕ {t('social.reply', { defaultValue: 'Reply' })}:{' '}
                  {replyTo.author.display_name}
                </Text>
              </Pressable>
            ) : null}
            <View className="flex-row items-end gap-2">
              <SocialTextField
                className="max-h-28 rounded-xl border border-border-subtle bg-surface px-3 py-3 text-base text-text-primary"
                value={text}
                onChange={changeText}
                editable={!sending}
                maxLength={SOCIAL_COMMENT_MAX_LENGTH}
                placeholder={t('social.writeComment', {
                  defaultValue: 'Write a comment',
                })}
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
      {reportedId ? (
        <ReportSheet
          target={{ comment_id: reportedId }}
          onClose={() => setReportedId(null)}
        />
      ) : null}
    </View>
  );
};

export default SocialPostScreen;
