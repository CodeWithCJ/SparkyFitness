import React from 'react';
import { useNowMs } from '../../hooks/useDeviceClock';
import { Alert, Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useCSSVariable } from 'uniwind';
import { formatLocalizedNumber } from '../../localization/i18n';
import type { SocialPost } from '@workspace/shared';
import Icon from '../Icon';
import SafeImage from '../SafeImage';
import AttachmentCard from './AttachmentCard';
import SocialAvatar from './SocialAvatar';
import SocialMarkdown from './SocialMarkdown';
import { AUDIENCE_ICONS, relativeTime } from './socialText';
import { useSocialMutation, socialQueryKeys } from '../../hooks/useSocial';
import { useAuthedImageSource } from '../../hooks/useAuthedImageSource';
import { useAppLocale } from '../../localization';
import * as socialApi from '../../services/api/socialApi';

interface PostCardProps {
  post: SocialPost;
  hideNutrition?: boolean;
  onOpen?: () => void;
  onAuthor?: (handle: string) => void;
  onRepost: () => void;
  /** Offered on the reader's own posts. */
  onEdit: () => void;
  onDeleted?: () => void;
}

const Action: React.FC<{
  icon:
    | 'like'
    | 'like-filled'
    | 'comment'
    | 'repeat'
    | 'bookmark'
    | 'bookmark-filled';
  label: string;
  count?: number;
  color: string;
  onPress: () => void;
}> = ({ icon, label, count, color, onPress }) => (
  <Pressable
    className="min-h-11 flex-row items-center gap-1.5 pr-6"
    accessibilityRole="button"
    accessibilityLabel={label}
    onPress={onPress}
  >
    <Icon name={icon} size={20} color={color} />
    {count ? (
      <Text className="text-sm text-text-secondary">
        {formatLocalizedNumber(count)}
      </Text>
    ) : null}
  </Pressable>
);

const PostCard: React.FC<PostCardProps> = ({
  post,
  hideNutrition,
  onOpen,
  onAuthor,
  onRepost,
  onEdit,
  onDeleted,
}) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const now = useNowMs();
  const queryClient = useQueryClient();
  const [muted, accent, danger] = useCSSVariable([
    '--color-text-muted',
    '--color-accent-primary',
    '--color-text-danger-subtle',
  ]) as [string, string, string];
  const { getPhotoSource } = useAuthedImageSource(
    '/api/v2/social/photos/file/'
  );
  const flag = useSocialMutation(
    (input: { kind: 'like' | 'save'; on: boolean }) =>
      socialApi.setSocialPostFlag(post.id, input.kind, input.on)
  );
  const act = useSocialMutation((work: () => Promise<unknown>) => work());
  // Show the tap before the server answers.
  const liked = flag.isPending
    ? flag.variables.kind === 'like'
      ? flag.variables.on
      : post.liked
    : post.liked;
  const content = post.is_repost ? post.original : post;

  const report = () =>
    act.mutate(async () => {
      await socialApi.reportSocial({ post_id: post.id, reason: 'other' });
      await queryClient.invalidateQueries({ queryKey: socialQueryKeys.all });
      Alert.alert(
        t('social.report.sent', {
          defaultValue: 'Report sent to the admin.',
        })
      );
    });

  const cancel = {
    text: t('common.cancel', { defaultValue: 'Cancel' }),
    style: 'cancel' as const,
  };
  const confirmDelete = () =>
    Alert.alert(
      t('social.deleteTitle', { defaultValue: 'Delete this post?' }),
      t('social.deleteDescription', {
        defaultValue: 'Its comments, likes and photos go with it.',
      }),
      [
        cancel,
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () =>
            act.mutate(async () => {
              await socialApi.deleteSocialPost(post.id);
              onDeleted?.();
            }),
        },
      ]
    );
  const openMenu = () => {
    if (post.is_yours) {
      Alert.alert(
        t('social.postMenu', { defaultValue: 'Post options' }),
        undefined,
        [
          {
            text: t('common.edit', { defaultValue: 'Edit' }),
            onPress: onEdit,
          },
          {
            text: t('common.delete', { defaultValue: 'Delete' }),
            style: 'destructive',
            onPress: confirmDelete,
          },
          cancel,
        ]
      );
      return;
    }
    Alert.alert(post.author.display_name, undefined, [
      {
        text: t('social.report.title', { defaultValue: 'Report' }),
        onPress: report,
      },
      {
        text: t('social.block', {
          defaultValue: 'Block {{name}}',
          name: post.author.display_name,
        }),
        style: 'destructive',
        onPress: () =>
          act.mutate(() =>
            socialApi.setPersonBlocked(post.author.user_id, 'block', true)
          ),
      },
      cancel,
    ]);
  };

  return (
    <View className="mb-3 rounded-xl bg-surface p-4 shadow-sm">
      <View className="flex-row items-center gap-3">
        <Pressable
          className="flex-1 flex-row items-center gap-3"
          accessibilityRole="button"
          onPress={() => onAuthor?.(post.author.handle)}
        >
          <SocialAvatar person={post.author} />
          <View className="flex-1">
            <Text className="text-base font-semibold text-text-primary">
              {post.author.display_name}
            </Text>
            <View className="flex-row items-center gap-1">
              <Text className="text-xs text-text-muted">
                {relativeTime(t, post.created_at, locale, now)}
              </Text>
              <Icon
                name={AUDIENCE_ICONS[post.audience]}
                size={11}
                color={muted}
              />
              {content?.place ? (
                <Text
                  className="flex-1 text-xs text-text-muted"
                  numberOfLines={1}
                >
                  {content.place.name}
                </Text>
              ) : null}
            </View>
          </View>
        </Pressable>
        <Pressable
          className="h-11 w-11 items-center justify-center"
          accessibilityRole="button"
          accessibilityLabel={t('social.postMenu', {
            defaultValue: 'Post options',
          })}
          onPress={openMenu}
        >
          <Icon name="ellipsis-horizontal" size={20} color={muted} />
        </Pressable>
      </View>

      {post.hidden ? (
        <Text className="mt-2 text-sm" style={{ color: danger }}>
          {t('social.hidden', { defaultValue: 'Hidden by the admin' })}
        </Text>
      ) : null}

      <Pressable onPress={onOpen} disabled={!onOpen}>
        {post.body ? (
          <View className="mt-2">
            <SocialMarkdown text={post.body} onMention={onAuthor} />
          </View>
        ) : null}
        {post.is_repost ? (
          <View className="mt-2 rounded-xl border border-border-subtle p-3">
            {post.original ? (
              <>
                <Text className="text-sm font-semibold text-text-primary">
                  {post.original.author.display_name}
                </Text>
                {post.original.body ? (
                  <SocialMarkdown
                    text={post.original.body}
                    fontSize={14}
                    onMention={onAuthor}
                  />
                ) : null}
              </>
            ) : (
              <Text className="text-sm text-text-muted">
                {t('social.unavailable', {
                  defaultValue: "This post isn't available.",
                })}
              </Text>
            )}
          </View>
        ) : null}
        {content?.attachments.map((attachment) => (
          <AttachmentCard
            key={attachment.id}
            snapshot={attachment.snapshot}
            hideNutrition={hideNutrition && !post.is_yours}
          />
        ))}
        {content?.photos.map((photo) => (
          <SafeImage
            key={photo.id}
            source={getPhotoSource(photo.id)}
            accessibilityLabel={photo.alt_text ?? undefined}
            style={{
              width: '100%',
              aspectRatio: Math.max(0.8, photo.width / (photo.height || 1)),
              borderRadius: 12,
              marginTop: 12,
            }}
            contentFit="cover"
          />
        ))}
      </Pressable>

      <View className="mt-2 flex-row border-t border-border-subtle pt-1">
        <Action
          icon={liked ? 'like-filled' : 'like'}
          label={t('social.like', { defaultValue: 'Like' })}
          count={post.like_count + (liked === post.liked ? 0 : liked ? 1 : -1)}
          color={liked ? accent : muted}
          onPress={() => flag.mutate({ kind: 'like', on: !liked })}
        />
        <Action
          icon="comment"
          label={t('social.comments', { defaultValue: 'Comments' })}
          count={post.comment_count}
          color={muted}
          onPress={() => onOpen?.()}
        />
        {!post.is_repost && (post.audience === 'public' || post.is_yours) ? (
          <Action
            icon="repeat"
            label={t('social.repost', { defaultValue: 'Re-share' })}
            count={post.repost_count}
            color={muted}
            onPress={onRepost}
          />
        ) : null}
        <View className="flex-1" />
        <Action
          icon={post.saved ? 'bookmark-filled' : 'bookmark'}
          label={t('social.save', { defaultValue: 'Save post' })}
          color={post.saved ? accent : muted}
          onPress={() => flag.mutate({ kind: 'save', on: !post.saved })}
        />
      </View>
    </View>
  );
};

export default PostCard;
