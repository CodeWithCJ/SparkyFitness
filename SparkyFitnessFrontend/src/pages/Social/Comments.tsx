import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  escapeHandle,
  SOCIAL_COMMENT_MAX_LENGTH,
  type SocialComment,
} from '@workspace/shared';
import { SendHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSocialMutation } from '@/hooks/Social/useSocial';
import { cn } from '@/lib/utils';
import LoadError from '@/pages/Challenges/LoadError';
import { socialActions, useSocialComments } from '@/hooks/Social/useSocialData';
import { SocialAvatar } from './SocialAvatar';
import { SocialEditor } from './SocialEditor';
import { SocialText } from './SocialText';
import { relativeTime } from './socialCopy';
import type { ReportTarget } from './ReportDialog';

export const Comments = ({
  postId,
  postIsYours,
  onReport,
}: {
  postId: string;
  postIsYours: boolean;
  onReport: (target: ReportTarget) => void;
}) => {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState('');
  // The editor reads its text once: `version` makes a new one for a new draft.
  const [draft, setDraft] = useState({ text: '', version: 0 });
  const startDraft = (next: string) => {
    setText(next);
    setDraft(({ version }) => ({ text: next, version: version + 1 }));
    setClientId(crypto.randomUUID());
  };
  const [replyTo, setReplyTo] = useState<SocialComment | null>(null);
  const [editing, setEditing] = useState<SocialComment | null>(null);
  // Kept until the comment is accepted, so a retry is not a second comment.
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const comments = useSocialComments(postId);
  const send = useSocialMutation<void, SocialComment>(
    () =>
      editing
        ? socialActions.updateComment(editing.id, text.trim())
        : socialActions.addComment(postId, {
            body: text.trim(),
            parent_id: replyTo?.id,
            client_id: clientId,
          }),
    () => {
      setReplyTo(null);
      setEditing(null);
      startDraft('');
    }
  );
  // The draft is not changed while it is being sent.
  const sending = send.isPending;
  // A changed comment is a new one: the old id would return what was sent first.
  const changeDraft = (next: string) => {
    setText(next);
    setClientId(crypto.randomUUID());
  };
  const canSend =
    !sending && text.trim() !== '' && text.length <= SOCIAL_COMMENT_MAX_LENGTH;
  const submit = () => {
    if (canSend) send.mutate();
  };
  const like = useSocialMutation((comment: SocialComment) =>
    socialActions.setCommentLike(comment.id, !comment.liked)
  );
  const remove = useSocialMutation((id: string) =>
    socialActions.deleteComment(id)
  );

  const items = comments.data?.items ?? [];
  const ids = new Set(items.map((comment) => comment.id));
  // A reply whose parent the reader cannot see still shows, on its own.
  const roots = items.filter(
    (comment) => !comment.parent_id || !ids.has(comment.parent_id)
  );
  const thread = (comment: SocialComment, reply = false) => (
    <div key={comment.id} className={cn('flex gap-2', reply && 'ml-10')}>
      <SocialAvatar person={comment.author} className="h-8 w-8" />
      <div className="min-w-0 flex-1">
        <div className="rounded-2xl bg-muted/60 px-3 py-2">
          <Link
            to={`/social/u/${comment.author.handle}`}
            className="text-sm font-semibold hover:underline"
          >
            {comment.author.display_name}
          </Link>
          <SocialText>{comment.body}</SocialText>
        </div>
        <div className="flex flex-wrap items-center gap-3 px-3 pt-1 text-xs text-muted-foreground">
          <span>{relativeTime(comment.created_at, i18n.language)}</span>
          {comment.edited_at && <span>{t('social.edited', 'edited')}</span>}
          {comment.hidden && (
            <span className="text-destructive">
              {t('social.hidden', 'Hidden by the admin')}
            </span>
          )}
          <button
            type="button"
            className={cn('font-medium', comment.liked && 'text-rose-600')}
            aria-pressed={comment.liked}
            onClick={() => like.mutate(comment)}
          >
            {t('social.like', 'Like')}
            {comment.like_count > 0 && ` (${comment.like_count})`}
          </button>
          <button
            type="button"
            className="font-medium"
            disabled={sending}
            onClick={() => {
              setEditing(null);
              setReplyTo(comment);
              startDraft(`@${escapeHandle(comment.author.handle)} `);
            }}
          >
            {t('social.reply', 'Reply')}
          </button>
          {comment.is_yours && (
            <button
              type="button"
              disabled={sending}
              onClick={() => {
                setReplyTo(null);
                setEditing(comment);
                startDraft(comment.body);
              }}
            >
              {t('common.edit', 'Edit')}
            </button>
          )}
          {(comment.is_yours || postIsYours) && (
            <button type="button" onClick={() => remove.mutate(comment.id)}>
              {t('common.delete', 'Delete')}
            </button>
          )}
          {!comment.is_yours && (
            <button
              type="button"
              onClick={() => onReport({ comment_id: comment.id })}
            >
              {t('social.report.title', 'Report')}
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {comments.isError && (
        <LoadError
          message={t('social.loadFailed', 'Could not load this.')}
          onRetry={() => void comments.refetch()}
        />
      )}
      {roots.map((comment) => (
        <div key={comment.id} className="space-y-2">
          {thread(comment)}
          {items
            .filter((reply) => reply.parent_id === comment.id)
            .map((reply) => thread(reply, true))}
        </div>
      ))}
      {(replyTo || editing) && (
        <button
          type="button"
          className="text-xs text-muted-foreground underline"
          disabled={sending}
          onClick={() => {
            setReplyTo(null);
            setEditing(null);
            startDraft('');
          }}
        >
          {editing
            ? t('social.cancelEdit', 'Cancel editing')
            : t('social.cancelReply', 'Cancel reply')}
        </button>
      )}
      <form
        className="flex items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <SocialEditor
          key={draft.version}
          compact
          initialValue={draft.text}
          autoFocus={draft.text !== ''}
          label={t('social.writeComment', 'Write a comment')}
          placeholder={t('social.writeComment', 'Write a comment')}
          disabled={sending}
          onChange={changeDraft}
          onSubmit={submit}
        />
        <Button
          type="submit"
          size="icon"
          variant="ghost"
          disabled={!canSend}
          aria-label={t('social.send', 'Send')}
        >
          <SendHorizontal className="h-4 w-4" />
        </Button>
      </form>
      {text.length > SOCIAL_COMMENT_MAX_LENGTH && (
        <p className="text-xs text-destructive">
          {text.length} / {SOCIAL_COMMENT_MAX_LENGTH}
        </p>
      )}
    </div>
  );
};
