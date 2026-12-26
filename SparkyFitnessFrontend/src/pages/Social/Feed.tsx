import { useTranslation } from 'react-i18next';
import type { SocialOwnProfile } from '@workspace/shared';
import type { SocialFeedScope } from '@/hooks/Social/useSocialData';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useSocialFeed } from '@/hooks/Social/useSocial';
import { LoadMore } from './LoadMore';
import { PostCard } from './PostCard';

export const PostSkeleton = () => (
  <Card className="space-y-3 p-4">
    <div className="flex items-center gap-3">
      <Skeleton className="h-10 w-10 rounded-full" />
      <div className="space-y-1.5">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-3 w-20" />
      </div>
    </div>
    <Skeleton className="h-4 w-4/5" />
    <Skeleton className="h-32 w-full rounded-xl" />
  </Card>
);

export const Feed = ({
  scope,
  authorId,
  profile,
  isChild,
}: {
  scope: SocialFeedScope;
  authorId?: string;
  profile: SocialOwnProfile;
  isChild: boolean;
}) => {
  const { t } = useTranslation();
  const feed = useSocialFeed(scope, authorId);
  const posts = feed.data?.pages.flatMap((page) => page.items) ?? [];
  const empty = {
    following: t(
      'social.empty.following',
      'Nothing here yet. Write a post, or find people to follow.'
    ),
    everyone: t(
      'social.empty.everyone',
      'Only posts shared with Everyone appear here. You choose who sees a post under your name when you write it.'
    ),
    saved: t('social.empty.saved', 'Posts you save appear here.'),
    liked: t('social.empty.liked', 'Posts you like appear here.'),
    commented: t('social.empty.commented', 'Posts you comment on appear here.'),
    author: t('social.empty.author', 'No posts to show.'),
  }[scope];

  if (feed.isLoading) {
    return (
      <div className="space-y-3">
        <PostSkeleton />
        <PostSkeleton />
      </div>
    );
  }
  // A later page that failed keeps what is already on screen.
  if (feed.isError && !feed.data) {
    return (
      <Card>
        <CardContent className="space-y-3 pt-6 text-center text-sm">
          <p>{t('social.feedFailed', 'Could not load posts.')}</p>
          <Button variant="outline" onClick={() => feed.refetch()}>
            {t('common.retry', 'Retry')}
          </Button>
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="space-y-3">
      {posts.length === 0 && (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            {empty}
          </CardContent>
        </Card>
      )}
      {posts.map((post) => (
        <PostCard
          key={post.id}
          post={post}
          profile={profile}
          isChild={isChild}
        />
      ))}
      {feed.isFetchingNextPage && <PostSkeleton />}
      <LoadMore query={feed} />
      {posts.length > 0 && !feed.hasNextPage && (
        <p className="py-4 text-center text-sm text-muted-foreground">
          {t('social.feedEnd', "You've seen everything here.")}
        </p>
      )}
    </div>
  );
};
