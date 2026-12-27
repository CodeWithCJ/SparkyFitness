import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { SocialOwnProfile } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { isNotFound, useSocialMutation } from '@/hooks/Social/useSocial';
import {
  socialActions,
  useSocialProfile,
  type SocialFeedScope,
} from '@/hooks/Social/useSocialData';
import { Feed, PostSkeleton } from './Feed';
import { ProfileForm } from './ProfileForm';
import { ReportDialog, type ReportTarget } from './ReportDialog';
import { SocialAvatar } from './SocialAvatar';
import LoadError from '@/pages/Challenges/LoadError';

export const Profile = ({
  handle,
  own,
  isChild,
}: {
  handle: string;
  own: SocialOwnProfile;
  isChild: boolean;
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [list, setList] = useState<SocialFeedScope>('author');
  const [leaving, setLeaving] = useState(false);
  const [reporting, setReporting] = useState<ReportTarget | null>(null);
  // The handle of the profile on screen, or null once it has been left.
  const shownHandle = useRef<string | null>(handle);
  useEffect(() => {
    shownHandle.current = handle;
    return () => {
      shownHandle.current = null;
    };
  }, [handle]);
  const profile = useSocialProfile(handle);
  const act = useSocialMutation((work: () => Promise<unknown>) => work());

  if (profile.isLoading) return <PostSkeleton />;
  const person = profile.data;
  // Gone is gone, even with an earlier copy still cached.
  const missing = isNotFound(profile.error);
  if (!person || missing) {
    if (profile.isError && !missing) {
      return (
        <LoadError
          message={t('social.loadFailed', 'Could not load this.')}
          onRetry={() => void profile.refetch()}
        />
      );
    }
    return (
      <Card>
        <CardContent className="pt-6 text-center text-sm text-muted-foreground">
          {t('social.errors.notFound', "This isn't available any more.")}
        </CardContent>
      </Card>
    );
  }
  const counts = [
    [
      person.post_count,
      t('social.postCount', {
        count: person.post_count,
        defaultValue_one: 'Post',
        defaultValue_other: 'Posts',
      }),
    ],
    [
      person.follower_count,
      t('social.followerCount', {
        count: person.follower_count,
        defaultValue_one: 'Follower',
        defaultValue_other: 'Followers',
      }),
    ],
    [person.following_count, t('social.following', 'Following')],
  ] as const;

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex items-center gap-4">
            <SocialAvatar person={person} className="h-16 w-16" />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-xl font-bold">
                {person.display_name}
              </h2>
              <p className="truncate text-sm text-muted-foreground">
                @{person.handle}
              </p>
            </div>
          </div>
          {person.bio && (
            <p className="whitespace-pre-wrap text-sm">{person.bio}</p>
          )}
          <div className="flex gap-6 text-sm">
            {counts.map(([count, label]) => (
              <div key={label}>
                <span className="font-semibold tabular-nums">{count}</span>{' '}
                <span className="text-muted-foreground">{label}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {person.is_you ? (
              <>
                <Button variant="outline" onClick={() => setEditing(true)}>
                  {t('social.profile.edit', 'Edit profile')}
                </Button>
                <Button
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => setLeaving(true)}
                >
                  {t('social.leave', 'Leave Social')}
                </Button>
              </>
            ) : (
              <>
                {!isChild && (
                  <Button
                    variant={
                      person.following === 'none' ? 'default' : 'outline'
                    }
                    disabled={act.isPending}
                    onClick={() =>
                      act.mutate(() =>
                        person.following === 'none'
                          ? socialActions.follow(person.user_id)
                          : socialActions.unfollow(person.user_id)
                      )
                    }
                  >
                    {person.following === 'none'
                      ? t('social.follow', 'Follow')
                      : person.following === 'pending'
                        ? t('social.requested', 'Requested')
                        : t('social.unfollow', 'Unfollow')}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  onClick={() => setReporting({ user_id: person.user_id })}
                >
                  {t('social.report.title', 'Report')}
                </Button>
                <Button
                  variant="ghost"
                  className="text-destructive"
                  onClick={() =>
                    act.mutate(() =>
                      socialActions.setBlocked(person.user_id, 'block', true)
                    )
                  }
                >
                  {t('social.blockConfirm', 'Block')}
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>
      {person.is_you && (
        <Tabs
          value={list}
          onValueChange={(value) => setList(value as SocialFeedScope)}
        >
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="author">
              {t('social.profile.posts', 'Posts')}
            </TabsTrigger>
            <TabsTrigger value="liked">
              {t('social.profile.liked', 'Liked')}
            </TabsTrigger>
            <TabsTrigger value="commented">
              {t('social.profile.commented', 'Commented')}
            </TabsTrigger>
          </TabsList>
          {list !== 'author' && (
            <p className="pt-2 text-center text-xs text-muted-foreground">
              {t('social.profile.onlyYou', 'Only you can see this list.')}
            </p>
          )}
        </Tabs>
      )}
      <Feed
        scope={person.is_you ? list : 'author'}
        authorId={
          person.is_you && list !== 'author' ? undefined : person.user_id
        }
        profile={own}
        isChild={isChild}
      />
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {t('social.profile.edit', 'Edit profile')}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {t('social.profile.edit', 'Edit profile')}
            </DialogDescription>
          </DialogHeader>
          <ProfileForm
            profile={own}
            onSaved={(saved) => {
              setEditing(false);
              // The page's address is the handle.
              // A late answer must not pull the reader back from another page.
              if (saved.handle !== handle && shownHandle.current === handle) {
                navigate(`/social/u/${saved.handle}`, { replace: true });
              }
            }}
          />
        </DialogContent>
      </Dialog>
      <ConfirmationDialog
        open={leaving}
        onOpenChange={setLeaving}
        variant="destructive"
        title={t('social.leaveTitle', 'Leave Social?')}
        description={t(
          'social.leaveDescription',
          'Your profile, posts, photos, comments and likes are deleted. This cannot be undone.'
        )}
        confirmLabel={t('social.leave', 'Leave Social')}
        onConfirm={() => {
          act.mutate(() => socialActions.leave());
          setLeaving(false);
        }}
      />
      <ReportDialog target={reporting} onClose={() => setReporting(null)} />
    </div>
  );
};
