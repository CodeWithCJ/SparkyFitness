import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { Bell, ImagePlus, MapPin, NotebookPen, Users } from 'lucide-react';
import { SOCIAL_PHOTO_TYPES, type SocialOwnProfile } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useAuth } from '@/hooks/useAuth';
import { isNotFound, useSocialStatus } from '@/hooks/Social/useSocial';
import {
  useSocialPost,
  type SocialFeedScope,
} from '@/hooks/Social/useSocialData';
import { Composer, type ComposerStart } from './Composer';
import { DiaryPicker } from './DiaryPicker';
import { Feed, PostSkeleton } from './Feed';
import { Notifications } from './Notifications';
import { People } from './People';
import { PostCard } from './PostCard';
import { Profile } from './Profile';
import { ProfileForm } from './ProfileForm';
import { Sidebar } from './Sidebar';
import { SocialAvatar } from './SocialAvatar';
import LoadError from '@/pages/Challenges/LoadError';
import { entryFor, type SharedEntry } from './shareDraft';

const Notice = ({ children }: { children: string }) => (
  <Card>
    <CardContent className="pt-6 text-center text-sm text-muted-foreground">
      {children}
    </CardContent>
  </Card>
);

const SinglePost = ({
  id,
  profile,
  isChild,
}: {
  id: string;
  profile: SocialOwnProfile;
  isChild: boolean;
}) => {
  const { t } = useTranslation();
  const post = useSocialPost(id);
  if (post.isLoading) return <PostSkeleton />;
  const missing = isNotFound(post.error);
  if (post.isError && !post.data && !missing) {
    return (
      <LoadError
        message={t('social.loadFailed', 'Could not load this.')}
        onRetry={() => void post.refetch()}
      />
    );
  }
  // Gone is gone, even with an earlier copy still cached.
  return post.data && !missing ? (
    <PostCard
      post={post.data}
      profile={profile}
      isChild={isChild}
      showComments
    />
  ) : (
    <Notice>{t('social.unavailable', "This post isn't available.")}</Notice>
  );
};

/**
 * `/social` (the feed), `/social/people`, `/social/notifications`,
 * `/social/u/:handle` and `/social/post/:postId`. Owner-only.
 */
const Social = () => {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const { user } = useAuth();
  const status = useSocialStatus();
  const { handle, postId } = useParams();
  const location = useLocation();
  const { pathname } = location;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [scope, setScope] = useState<SocialFeedScope>('following');
  // 'text' is the plain window. The buttons under the box ask for their part
  // first: Photo and From diary open it once something is chosen.
  const [composing, setComposing] = useState<
    ComposerStart | { entry: SharedEntry } | 'text' | null
  >(() => {
    // A share card from another screen arrives as a picture to post.
    const picture: unknown = location.state?.sharePhoto;
    return picture instanceof File ? { pictures: [picture] } : null;
  });
  const [picking, setPicking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const shared = entryFor(
    params.get('share'),
    params.get('id'),
    params.get('label') ?? ''
  );

  if (isActingOnBehalf) {
    return (
      <Notice>
        {t('social.ownOnly', 'Social is only available for your own account.')}
      </Notice>
    );
  }
  if (status.isLoading) return <PostSkeleton />;
  // A failed refresh keeps the page, and with it whatever is being written.
  if (!status.data) {
    return (
      <LoadError
        message={t('social.feedFailed', 'Could not load posts.')}
        onRetry={() => void status.refetch()}
      />
    );
  }
  if (!status.data.enabled) {
    return (
      <Notice>
        {t('social.disabled', 'Social is turned off on this server.')}
      </Notice>
    );
  }
  const { profile, is_child: isChild } = status.data;
  if (!profile) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle>{t('social.join.title', 'Join Social')}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {t(
              'social.join.description',
              'Share workouts and meals with people on this server. Nobody can find you until you join, and your diary stays private.'
            )}
          </p>
        </CardHeader>
        <CardContent>
          <ProfileForm
            defaultName={user?.fullName ?? ''}
            defaultHandle={status.data.reserved_handle ?? undefined}
            reportContact={status.data.report_contact}
          />
        </CardContent>
      </Card>
    );
  }

  const view = postId
    ? 'post'
    : handle
      ? 'profile'
      : pathname.endsWith('/people')
        ? 'people'
        : pathname.endsWith('/notifications')
          ? 'notifications'
          : 'feed';
  const badge = status.data.unread_notifications;
  const requests = status.data.pending_requests;
  const count = (value: number) =>
    value > 0 ? (
      <span className="ml-1.5 rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
        {value}
      </span>
    ) : null;

  return (
    <div className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-[minmax(0,600px)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">
            <Link to="/social">{t('nav.social', 'Social')}</Link>
          </h1>
          <div className="flex items-center gap-1">
            <Button asChild variant="ghost" size="sm">
              <Link to="/social/people">
                <Users className="mr-1.5 h-4 w-4" />
                {t('social.people', 'People')}
                {count(requests)}
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link
                to="/social/notifications"
                aria-label={t('social.notifications', 'Notifications')}
              >
                <Bell className="h-4 w-4" />
                {count(badge)}
              </Link>
            </Button>
            <Link
              to={`/social/u/${profile.handle}`}
              aria-label={t('social.yourProfile', 'Your profile')}
            >
              <SocialAvatar person={profile} className="h-8 w-8" />
            </Link>
          </div>
        </div>

        {view === 'feed' && (
          <>
            <Card className="space-y-3 p-4">
              <button
                type="button"
                className="flex w-full items-center gap-3 text-left"
                onClick={() => setComposing('text')}
              >
                <SocialAvatar person={profile} />
                <span className="flex-1 rounded-full border bg-muted/40 px-4 py-2 text-sm text-muted-foreground">
                  {t('social.prompt', 'Share a workout, a meal or a thought')}
                </span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept={SOCIAL_PHOTO_TYPES.join(',')}
                multiple
                hidden
                data-testid="social-start-photos"
                onChange={(event) => {
                  const pictures = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  if (pictures.length > 0) setComposing({ pictures });
                }}
              />
              <div className="flex justify-around border-t pt-2">
                {(
                  [
                    [ImagePlus, t('social.composer.photo', 'Photo'), 'photo'],
                    [
                      NotebookPen,
                      t('social.composer.diary', 'From diary'),
                      'diary',
                    ],
                    [MapPin, t('social.composer.checkIn', 'Check in'), 'place'],
                  ] as const
                ).map(([Icon, label, step]) => (
                  <Button
                    key={label}
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    onClick={() => {
                      if (step === 'photo') fileRef.current?.click();
                      else if (step === 'diary') setPicking(true);
                      else setComposing('place');
                    }}
                  >
                    <Icon className="mr-1.5 h-4 w-4" />
                    {label}
                  </Button>
                ))}
              </div>
            </Card>
            <Tabs
              value={scope}
              onValueChange={(value) => setScope(value as SocialFeedScope)}
            >
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="following">
                  {t('social.following', 'Following')}
                </TabsTrigger>
                <TabsTrigger value="everyone">
                  {t('social.audience.public', 'Everyone')}
                </TabsTrigger>
                <TabsTrigger value="saved">
                  {t('social.saved', 'Saved')}
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <Feed scope={scope} profile={profile} isChild={isChild} />
          </>
        )}
        {view === 'people' && <People isChild={isChild} />}
        {view === 'notifications' && <Notifications />}
        {view === 'profile' && (
          <Profile
            key={handle}
            handle={handle!}
            own={profile}
            isChild={isChild}
          />
        )}
        {view === 'post' && (
          <SinglePost
            key={postId}
            id={postId!}
            profile={profile}
            isChild={isChild}
          />
        )}
      </div>

      <Sidebar profile={profile} isChild={isChild} view={view} />

      <DiaryPicker
        open={picking}
        onOpenChange={setPicking}
        onPick={(entry) => setComposing({ entry })}
      />
      {(composing || shared) && (
        <Composer
          open
          onOpenChange={(open) => {
            if (open) return;
            setComposing(null);
            if (location.state) {
              navigate('/social', { replace: true });
            }
            if (shared) {
              setParams({}, { replace: true });
              navigate('/social', { replace: true });
            }
          }}
          profile={profile}
          isChild={isChild}
          initialEntry={
            composing && typeof composing === 'object' && 'entry' in composing
              ? composing.entry
              : shared
          }
          start={
            composing === 'place' ||
            (composing &&
              typeof composing === 'object' &&
              'pictures' in composing)
              ? composing
              : undefined
          }
        />
      )}
    </div>
  );
};

export default Social;
