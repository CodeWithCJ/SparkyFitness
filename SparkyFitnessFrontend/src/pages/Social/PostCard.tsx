import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  Bookmark,
  Heart,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Repeat2,
} from 'lucide-react';
import type {
  SocialOwnProfile,
  SocialPhoto,
  SocialPost,
  SocialPostContent,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { usePostFlag, useSocialMutation } from '@/hooks/Social/useSocial';
import { cn } from '@/lib/utils';
import { socialActions } from '@/hooks/Social/useSocialData';
import { AttachmentCard } from './AttachmentCard';
import { Comments } from './Comments';
import { Composer } from './Composer';
import { ReportDialog, type ReportTarget } from './ReportDialog';
import { SocialAvatar } from './SocialAvatar';
import { SocialText } from './SocialText';
import { AUDIENCE_ICONS, audienceLabel, relativeTime } from './socialCopy';

const LONG_TEXT = 420;

const Photos = ({ photos }: { photos: SocialPhoto[] }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState<SocialPhoto | null>(null);
  if (photos.length === 0) return null;
  const shown = photos.slice(0, 4);
  return (
    <>
      <div
        className={cn(
          'grid gap-0.5 overflow-hidden sm:rounded-xl',
          photos.length > 1 && 'grid-cols-2'
        )}
      >
        {shown.map((photo, index) => (
          <button
            key={photo.id}
            type="button"
            className="relative block bg-muted"
            aria-label={photo.alt_text ?? t('social.openPhoto', 'Open photo')}
            onClick={() => setOpen(photo)}
          >
            <img
              src={photos.length > 1 ? photo.thumbnail_url : photo.url}
              alt={photo.alt_text ?? ''}
              loading="lazy"
              width={photo.width}
              height={photo.height}
              className={cn(
                'w-full object-cover',
                photos.length > 1 ? 'aspect-square' : 'max-h-[520px]'
              )}
            />
            {index === 3 && photos.length > 4 && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-2xl font-semibold text-white">
                +{photos.length - 4}
              </span>
            )}
          </button>
        ))}
      </div>
      <Dialog open={open !== null} onOpenChange={() => setOpen(null)}>
        <DialogContent className="max-w-4xl p-2">
          <DialogTitle className="sr-only">
            {open?.alt_text ?? t('social.photo', 'Photo')}
          </DialogTitle>
          {open && (
            <>
              <img
                src={open.url}
                alt={open.alt_text ?? ''}
                className="max-h-[80vh] w-full object-contain"
              />
              <div className="flex justify-center gap-1">
                {photos.length > 1 &&
                  photos.map((photo, index) => (
                    <Button
                      key={photo.id}
                      size="sm"
                      variant={photo.id === open.id ? 'default' : 'ghost'}
                      onClick={() => setOpen(photo)}
                    >
                      {index + 1}
                    </Button>
                  ))}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};

const AuthorLine = ({ post }: { post: SocialPostContent }) => {
  const { t, i18n } = useTranslation();
  const Audience = AUDIENCE_ICONS[post.audience];
  return (
    <div className="flex min-w-0 items-center gap-3">
      <SocialAvatar person={post.author} />
      <div className="min-w-0">
        <Link
          to={`/social/u/${post.author.handle}`}
          className="block truncate font-semibold leading-tight hover:underline"
        >
          {post.author.display_name}
        </Link>
        <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <Link to={`/social/post/${post.id}`} className="hover:underline">
            {relativeTime(post.created_at, i18n.language)}
          </Link>
          {post.edited_at && <span>· {t('social.edited', 'edited')}</span>}
          <span>·</span>
          <Audience
            className="h-3 w-3"
            aria-label={audienceLabel(t, post.audience)}
          />
          {post.place && (
            <span className="flex min-w-0 items-center gap-0.5">
              <span>·</span>
              <MapPin className="h-3 w-3" />
              <span className="truncate">{post.place.name}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

const Body = ({ post }: { post: SocialPostContent }) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const long = post.body.length > LONG_TEXT;
  return (
    <>
      {post.body && (
        <div className="px-4">
          <div className={cn(long && !expanded && 'max-h-32 overflow-hidden')}>
            <SocialText>{post.body}</SocialText>
          </div>
          {long && (
            <button
              type="button"
              className="mt-1 text-sm font-medium text-muted-foreground hover:underline"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded
                ? t('social.seeLess', 'See less')
                : t('social.seeMore', 'See more')}
            </button>
          )}
        </div>
      )}
      {post.attachments.map((attachment) => (
        <div key={attachment.id} className="px-4">
          <AttachmentCard snapshot={attachment.snapshot} />
        </div>
      ))}
      <div className="sm:px-4">
        <Photos photos={post.photos} />
      </div>
    </>
  );
};

export const PostCard = ({
  post,
  profile,
  isChild,
  showComments = false,
}: {
  post: SocialPost;
  profile: SocialOwnProfile;
  isChild: boolean;
  showComments?: boolean;
}) => {
  const { t } = useTranslation();
  const [commentsOpen, setCommentsOpen] = useState(showComments);
  const [reporting, setReporting] = useState<ReportTarget | null>(null);
  const [dialog, setDialog] = useState<'delete' | 'block' | null>(null);
  const [composer, setComposer] = useState<'edit' | 'repost' | null>(null);
  const like = usePostFlag('like');
  const save = usePostFlag('save');
  const remove = useSocialMutation(() => socialActions.deletePost(post.id));
  const block = useSocialMutation((kind: 'block' | 'mute') =>
    socialActions.setBlocked(post.author.user_id, kind, true)
  );
  // A re-share of a re-share is not a thing; share the original instead.
  const canRepost =
    !post.is_repost && (post.is_yours || post.audience === 'public');

  return (
    <Card className="space-y-3 overflow-hidden py-4" data-testid="social-post">
      <div className="flex items-start justify-between gap-2 px-4">
        <AuthorLine post={post} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              aria-label={t('social.postMenu', 'Post options')}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {post.is_yours ? (
              <>
                <DropdownMenuItem onSelect={() => setComposer('edit')}>
                  {t('common.edit', 'Edit')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="text-destructive"
                  onSelect={() => setDialog('delete')}
                >
                  {t('common.delete', 'Delete')}
                </DropdownMenuItem>
              </>
            ) : (
              <>
                <DropdownMenuItem
                  onSelect={() => setReporting({ post_id: post.id })}
                >
                  {t('social.report.title', 'Report')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => block.mutate('mute')}>
                  {t('social.mute', 'Mute {{name}}', {
                    name: post.author.display_name,
                  })}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="text-destructive"
                  onSelect={() => setDialog('block')}
                >
                  {t('social.block', 'Block {{name}}', {
                    name: post.author.display_name,
                  })}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {post.hidden && (
        <p className="px-4 text-sm text-destructive">
          {t('social.hidden', 'Hidden by the admin')}
        </p>
      )}
      <Body post={post} />
      {post.is_repost && (
        <div className="mx-4 space-y-3 rounded-xl border py-3">
          {post.original ? (
            <>
              <div className="px-4">
                <AuthorLine post={post.original} />
              </div>
              <Body post={post.original} />
            </>
          ) : (
            <p className="px-4 text-sm text-muted-foreground">
              {t('social.unavailable', "This post isn't available.")}
            </p>
          )}
        </div>
      )}

      <div className="mx-4 flex items-center gap-1 border-t pt-2 text-muted-foreground">
        <Button
          variant="ghost"
          size="sm"
          className={cn('gap-1.5', post.liked && 'text-rose-600')}
          aria-pressed={post.liked}
          aria-label={t('social.like', 'Like')}
          onClick={() => like.mutate({ id: post.id, on: !post.liked })}
        >
          <Heart className={cn('h-4 w-4', post.liked && 'fill-current')} />
          <span className="tabular-nums">{post.like_count || ''}</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5"
          aria-expanded={commentsOpen}
          aria-label={t('social.comments', 'Comments')}
          onClick={() => setCommentsOpen(!commentsOpen)}
        >
          <MessageCircle className="h-4 w-4" />
          <span className="tabular-nums">{post.comment_count || ''}</span>
        </Button>
        {canRepost && (
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            aria-label={t('social.repost', 'Re-share')}
            onClick={() => setComposer('repost')}
          >
            <Repeat2 className="h-4 w-4" />
            <span className="tabular-nums">{post.repost_count || ''}</span>
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          aria-pressed={post.saved}
          aria-label={t('social.save', 'Save post')}
          onClick={() => save.mutate({ id: post.id, on: !post.saved })}
        >
          <Bookmark
            className={cn('h-4 w-4', post.saved && 'fill-current text-primary')}
          />
        </Button>
      </div>

      {commentsOpen && (
        <div className="px-4">
          <Comments
            postId={post.id}
            postIsYours={post.is_yours}
            onReport={setReporting}
          />
        </div>
      )}

      <ReportDialog target={reporting} onClose={() => setReporting(null)} />
      <ConfirmationDialog
        open={dialog !== null}
        onOpenChange={(open) => !open && setDialog(null)}
        variant="destructive"
        title={
          dialog === 'block'
            ? t('social.block', 'Block {{name}}', {
                name: post.author.display_name,
              })
            : t('social.deleteTitle', 'Delete this post?')
        }
        description={
          dialog === 'block'
            ? t(
                'social.blockDescription',
                'Neither of you will see the other in Social.'
              )
            : t(
                'social.deleteDescription',
                'Its comments, likes and photos go with it.'
              )
        }
        confirmLabel={
          dialog === 'block'
            ? t('social.blockConfirm', 'Block')
            : t('common.delete', 'Delete')
        }
        onConfirm={() => {
          if (dialog === 'block') block.mutate('block');
          else remove.mutate(undefined);
          setDialog(null);
        }}
      />
      {composer && (
        <Composer
          open
          onOpenChange={(open) => !open && setComposer(null)}
          profile={profile}
          isChild={isChild}
          editing={composer === 'edit' ? post : null}
          repost={composer === 'repost' ? post : null}
        />
      )}
    </Card>
  );
};
