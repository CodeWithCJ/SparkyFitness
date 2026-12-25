import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { useSocialNotifications } from '@/hooks/Social/useSocialData';
import { SocialAvatar } from './SocialAvatar';
import { notificationText, relativeTime } from './socialCopy';

export const Notifications = () => {
  const { t, i18n } = useTranslation();
  const notifications = useSocialNotifications();

  const items = notifications.data?.items ?? [];
  return (
    <Card>
      <CardContent className="divide-y p-0">
        {notifications.isSuccess && items.length === 0 && (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {t('social.noNotifications', 'Nothing new.')}
          </p>
        )}
        {items.map((item) => (
          <Link
            key={item.id}
            to={
              item.post_id
                ? `/social/post/${item.post_id}`
                : item.type === 'follow_request'
                  ? '/social/people'
                  : `/social/u/${item.actor.handle}`
            }
            className={cn(
              'flex items-center gap-3 p-4 hover:bg-muted/50',
              !item.read && 'bg-primary/5'
            )}
          >
            <SocialAvatar person={item.actor} />
            <div className="min-w-0">
              <p className="text-sm">
                <span className="font-semibold">{item.actor.display_name}</span>{' '}
                {notificationText(t, item.type)}
              </p>
              <p className="text-xs text-muted-foreground">
                {relativeTime(item.created_at, i18n.language)}
              </p>
            </div>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
};
