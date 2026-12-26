import type { SocialReportBody } from '@workspace/shared';
import type { TFunction } from 'i18next';
import type { SocialAudience, SocialNotification } from '@workspace/shared';
import { Globe, Lock, Users, UsersRound, type LucideIcon } from 'lucide-react';

export const AUDIENCE_ICONS: Record<SocialAudience, LucideIcon> = {
  public: Globe,
  followers: UsersRound,
  family: Users,
  private: Lock,
};

export const audienceLabel = (t: TFunction, audience: SocialAudience) =>
  ({
    public: t('social.audience.public', 'Everyone'),
    followers: t('social.audience.followers', 'Followers'),
    family: t('social.audience.family', 'Family'),
    private: t('social.audience.private', 'Only me'),
  })[audience];

export const audienceHint = (t: TFunction, audience: SocialAudience) =>
  ({
    public: t('social.audience.publicHint', 'Anyone on this server'),
    followers: t('social.audience.followersHint', 'People you accepted'),
    family: t(
      'social.audience.familyHint',
      'People you gave family access to your posts'
    ),
    private: t('social.audience.privateHint', 'Nobody else'),
  })[audience];

export const notificationText = (
  t: TFunction,
  type: SocialNotification['type']
) =>
  ({
    follow_request: t(
      'social.notification.followRequest',
      'asked to follow you'
    ),
    follow: t('social.notification.follow', 'started following you'),
    follow_accepted: t(
      'social.notification.followAccepted',
      'accepted your follow request'
    ),
    post_like: t('social.notification.postLike', 'liked your post'),
    comment_like: t('social.notification.commentLike', 'liked your comment'),
    comment: t('social.notification.comment', 'commented on your post'),
    reply: t('social.notification.reply', 'replied to your comment'),
    mention: t('social.notification.mention', 'mentioned you'),
    repost: t('social.notification.repost', 're-shared your post'),
  })[type];

/** "3 min ago", "yesterday"; a date once it is older than a week. */
export function relativeTime(iso: string, locale: string): string {
  const then = new Date(iso);
  const seconds = (then.getTime() - Date.now()) / 1000;
  const format = new Intl.RelativeTimeFormat(locale, {
    numeric: 'auto',
    style: 'short',
  });
  if (seconds > -60) return format.format(0, 'second');
  if (seconds > -3600) return format.format(Math.round(seconds / 60), 'minute');
  if (seconds > -86400)
    return format.format(Math.round(seconds / 3600), 'hour');
  if (seconds > -7 * 86400) {
    return format.format(Math.round(seconds / 86400), 'day');
  }
  return then.toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    ...(then.getFullYear() === new Date().getFullYear()
      ? {}
      : { year: 'numeric' }),
  });
}

export const reportReasonLabels = (
  t: TFunction
): Record<SocialReportBody['reason'], string> => ({
  spam: t('social.report.spam', 'Spam'),
  harassment: t('social.report.harassment', 'Harassment or bullying'),
  hate: t('social.report.hate', 'Hate'),
  violence: t('social.report.violence', 'Violence or threats'),
  sexual: t('social.report.sexual', 'Sexual content'),
  self_harm: t('social.report.selfHarm', 'Self-harm or disordered eating'),
  other: t('social.report.other', 'Something else'),
});
