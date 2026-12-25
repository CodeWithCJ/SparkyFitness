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

/** "3 min ago"; a date once it is older than a week. */
export function relativeTime(iso: string, locale: string): string {
  const then = new Date(iso);
  const seconds = (then.getTime() - Date.now()) / 1000;
  // Hermes may lack RelativeTimeFormat; a short date is always safe.
  if (typeof Intl.RelativeTimeFormat === 'function' && seconds > -7 * 86400) {
    const format = new Intl.RelativeTimeFormat(locale, {
      numeric: 'auto',
      style: 'short',
    });
    if (seconds > -60) return format.format(0, 'second');
    if (seconds > -3600) {
      return format.format(Math.round(seconds / 60), 'minute');
    }
    if (seconds > -86400) {
      return format.format(Math.round(seconds / 3600), 'hour');
    }
    return format.format(Math.round(seconds / 86400), 'day');
  }
  return then.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/** Posts are limited markdown: a picture syntax never loads a remote image. */
export const safeMarkdown = (text: string) =>
  text.replace(/!\[/g, '[').replace(/^#{1,6}\s+/gm, '');
