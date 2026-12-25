import type { TFunction } from 'i18next';
import type { SocialAudience, SocialNotification } from '@workspace/shared';
import type { IconName } from '../Icon';

export const AUDIENCE_ICONS: Record<SocialAudience, IconName> = {
  public: 'globe',
  followers: 'people',
  family: 'people',
  private: 'lock-closed',
};

export const audienceLabel = (t: TFunction, audience: SocialAudience) =>
  ({
    public: t('social.audience.public', { defaultValue: 'Everyone' }),
    followers: t('social.audience.followers', { defaultValue: 'Followers' }),
    family: t('social.audience.family', { defaultValue: 'Family' }),
    private: t('social.audience.private', { defaultValue: 'Only me' }),
  })[audience];

export const notificationText = (
  t: TFunction,
  type: SocialNotification['type']
) =>
  ({
    follow_request: t('social.notification.followRequest', {
      defaultValue: 'asked to follow you',
    }),
    follow: t('social.notification.follow', {
      defaultValue: 'started following you',
    }),
    follow_accepted: t('social.notification.followAccepted', {
      defaultValue: 'accepted your follow request',
    }),
    post_like: t('social.notification.postLike', {
      defaultValue: 'liked your post',
    }),
    comment_like: t('social.notification.commentLike', {
      defaultValue: 'liked your comment',
    }),
    comment: t('social.notification.comment', {
      defaultValue: 'commented on your post',
    }),
    reply: t('social.notification.reply', {
      defaultValue: 'replied to your comment',
    }),
    mention: t('social.notification.mention', {
      defaultValue: 'mentioned you',
    }),
    repost: t('social.notification.repost', {
      defaultValue: 're-shared your post',
    }),
  })[type];

/** "5 min ago"; a date once it is a week old. Hermes has no relative formatter. */
export function relativeTime(
  t: TFunction,
  iso: string,
  locale: string,
  nowMs: number
): string {
  const then = new Date(iso);
  const minutes = Math.floor((nowMs - then.getTime()) / 60_000);
  if (minutes < 1) return t('social.time.now', { defaultValue: 'now' });
  if (minutes < 60) {
    return t('social.time.minutes', {
      count: minutes,
      defaultValue: '{{count}} min ago',
      defaultValue_one: '{{count}} min ago',
      defaultValue_other: '{{count}} min ago',
    });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return t('social.time.hours', {
      count: hours,
      defaultValue: '{{count}} h ago',
      defaultValue_one: '{{count}} h ago',
      defaultValue_other: '{{count}} h ago',
    });
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return t('social.time.days', {
      count: days,
      defaultValue: '{{count}} d ago',
      defaultValue_one: '{{count}} d ago',
      defaultValue_other: '{{count}} d ago',
    });
  }
  return then.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/** Posts are limited markdown: a picture syntax never loads a remote image. */
export const safeMarkdown = (text: string) =>
  text.replace(/!\[/g, '[').replace(/^#{1,6}\s+/gm, '');
