import { useCallback } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { SocialPage, SocialPost } from '@workspace/shared';
import { HttpApiError } from '@/api/api';
import * as socialApi from '@/api/Social/socialApi';
import { socialKeys } from '@/api/keys/social';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { toast } from '@/hooks/use-toast';

/** Social is the owner's own: nothing is read while acting for someone else. */
export const useSocialStatus = () => {
  const { isActingOnBehalf } = useActiveUser();
  return useQuery({
    queryKey: socialKeys.status(),
    queryFn: socialApi.getStatus,
    staleTime: 60 * 1000,
    refetchInterval: 2 * 60 * 1000,
    enabled: !isActingOnBehalf,
  });
};

/** A thing that is gone, as against a read that failed. */
export const isNotFound = (error: unknown) =>
  error instanceof HttpApiError && error.status === 404;

/** Says why something was refused, in the reader's language. */
export const useSocialErrorToast = () => {
  const { t } = useTranslation();
  return useCallback(
    (error: unknown) => {
      const code = error instanceof HttpApiError ? error.code : undefined;
      const messages: Record<string, string> = {
        SOCIAL_HANDLE_TAKEN: t(
          'social.errors.handleTaken',
          'That handle is taken.'
        ),
        SOCIAL_BLOCKED_WORD: t(
          'social.errors.blockedWord',
          'This text uses a word the server does not allow.'
        ),
        SOCIAL_RATE_LIMITED: t(
          'social.errors.rateLimited',
          'That is a lot in a short time. Try again later.'
        ),
        SOCIAL_CHILD_AUDIENCE: t(
          'social.errors.childAudience',
          'This account can share with family or keep posts private.'
        ),
        SOCIAL_CHILD_FOLLOW: t(
          'social.errors.childFollow',
          'Child accounts do not have followers.'
        ),
        SOCIAL_CANNOT_REPOST: t(
          'social.errors.cannotRepost',
          'This post cannot be re-shared.'
        ),
        SOCIAL_INVALID_PHOTO: t(
          'social.errors.invalidPhoto',
          'Use up to 10 JPEG, PNG, GIF or WebP pictures of at most 10 MB.'
        ),
        SOCIAL_PHOTO_TIMEOUT: t(
          'social.errors.photoTimeout',
          'A picture took too long to process. Try again.'
        ),
        SOCIAL_EMPTY_POST: t('social.errors.emptyPost', 'The post is empty.'),
        SOCIAL_POST_CHANGED: t(
          'social.errors.postChanged',
          'This post was changed since you opened it. Close this window and edit it again.'
        ),
        SOCIAL_TOO_MANY: t(
          'social.errors.tooMany',
          'A post can have up to 10 pictures and 4 diary entries.'
        ),
        SOCIAL_THREAD_FULL: t(
          'social.errors.threadFull',
          'This post has reached its comment limit.'
        ),
        SOCIAL_NOT_FOUND: t(
          'social.errors.notFound',
          "This isn't available any more."
        ),
      };
      toast({
        title: t('common.error', 'Error'),
        description:
          (code && messages[code]) ??
          t('social.errors.generic', 'Something went wrong. Try again.'),
        variant: 'destructive',
      });
    },
    [t]
  );
};

/** A change that can move counts, lists and pages all at once. */
export const useSocialMutation = <TInput, TResult>(
  mutationFn: (input: TInput) => Promise<TResult>,
  onSuccess?: (result: TResult) => void
) => {
  const queryClient = useQueryClient();
  const onError = useSocialErrorToast();
  return useMutation({
    mutationFn,
    onSuccess: (result) => {
      onSuccess?.(result);
      return queryClient.invalidateQueries({ queryKey: socialKeys.all });
    },
    onError: (error) => {
      onError(error);
      // The copy on screen is out of date.
      if (error instanceof HttpApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: socialKeys.all });
      }
    },
    meta: { silentError: true },
  });
};

export const useSocialFeed = (
  scope: socialApi.SocialFeedScope,
  authorId?: string
) =>
  useInfiniteQuery({
    queryKey: socialKeys.feed(scope, authorId),
    queryFn: ({ pageParam }) => socialApi.getFeed(scope, pageParam, authorId),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });

/** Applies a change to every cached copy of one post. */
function patchPost(
  queryClient: QueryClient,
  id: string,
  patch: (post: SocialPost) => SocialPost
) {
  const apply = (post: SocialPost) => (post.id === id ? patch(post) : post);
  queryClient.setQueriesData<InfiniteData<SocialPage<SocialPost>>>(
    { queryKey: socialKeys.feeds() },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: page.items.map(apply),
        })),
      }
  );
  queryClient.setQueryData<SocialPost>(
    socialKeys.post(id),
    (post) => post && apply(post)
  );
}

/** Like and save answer the click at once, and undo if the server refuses. */
export const usePostFlag = (flag: 'like' | 'save') => {
  const queryClient = useQueryClient();
  const onError = useSocialErrorToast();
  const set = (id: string, on: boolean) =>
    patchPost(queryClient, id, (post) =>
      flag === 'save'
        ? { ...post, saved: on }
        : {
            ...post,
            liked: on,
            like_count: post.like_count + (on === post.liked ? 0 : on ? 1 : -1),
          }
    );
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) =>
      socialApi.setPostFlag(id, flag, on),
    // A read already on its way would put the old flag back over the new one.
    onMutate: async ({ id, on }) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: socialKeys.feeds() }),
        queryClient.cancelQueries({ queryKey: socialKeys.post(id) }),
      ]);
      set(id, on);
    },
    // It moves a post in or out of a list, which a patch cannot do.
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: socialKeys.feed(flag === 'save' ? 'saved' : 'liked'),
      }),
    onError: (error, { id, on }) => {
      set(id, !on);
      onError(error);
      // Another click may have crossed this one, so ask what is stored.
      void queryClient.invalidateQueries({ queryKey: socialKeys.feeds() });
      void queryClient.invalidateQueries({ queryKey: socialKeys.post(id) });
    },
    meta: { silentError: true },
  });
};
