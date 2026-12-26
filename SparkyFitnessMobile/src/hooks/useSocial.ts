import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import * as socialApi from '../services/api/socialApi';
import { ApiError } from '../services/api/errors';
import { useMobileFeatures } from './useMobileFeatures';

/**
 * Other people change this data, and the app's default never refetches: what
 * was read a while ago is read again when a screen shows it.
 */
const FRESH_MS = 30_000;

export const socialQueryKeys = {
  all: ['social'] as const,
  status: ['social', 'status'] as const,
  feed: (scope: string, authorId?: string) =>
    ['social', 'feed', scope, authorId ?? null] as const,
  post: (id: string) => ['social', 'post', id] as const,
  comments: (id: string) => ['social', 'comments', id] as const,
  profile: (handle: string) => ['social', 'profile', handle] as const,
  people: (list: string, q: string) => ['social', 'people', list, q] as const,
  notifications: ['social', 'notifications'] as const,
};

/**
 * Whether Social can be used: the server has it on, and the app's own switch
 * (Settings → Features) is on. Nothing is read while the switch is off.
 */
export function useSocialStatus() {
  const { isEnabled } = useMobileFeatures();
  const on = isEnabled('social');
  const query = useQuery({
    queryKey: socialQueryKeys.status,
    queryFn: socialApi.fetchSocialStatus,
    staleTime: 60_000,
    enabled: on,
  });
  return {
    status: query.data ?? null,
    /** The person's own switch, whatever the server answers. */
    isOn: on,
    isAvailable: on && query.data?.enabled === true,
    isLoading: on && query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

export const useSocialFeed = (
  scope: socialApi.SocialFeedScope,
  authorId?: string,
  enabled = true
) =>
  useInfiniteQuery({
    queryKey: socialQueryKeys.feed(scope, authorId),
    queryFn: ({ pageParam }) =>
      socialApi.fetchSocialFeed(scope, pageParam, authorId),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    staleTime: FRESH_MS,
    enabled,
  });

export const useSocialPost = (id: string, enabled = true) =>
  useQuery({
    queryKey: socialQueryKeys.post(id),
    queryFn: () => socialApi.fetchSocialPost(id),
    retry: false,
    staleTime: FRESH_MS,
    enabled,
  });

export const useSocialComments = (id: string) =>
  useQuery({
    queryKey: socialQueryKeys.comments(id),
    queryFn: () => socialApi.fetchSocialComments(id),
    staleTime: FRESH_MS,
  });

export const useSocialProfile = (handle: string) =>
  useQuery({
    queryKey: socialQueryKeys.profile(handle),
    queryFn: () => socialApi.fetchSocialProfile(handle),
    staleTime: FRESH_MS,
    retry: false,
  });

export const useSocialPeople = (
  list: socialApi.SocialPeopleList,
  q = '',
  enabled = true
) =>
  useQuery({
    queryKey: socialQueryKeys.people(list, q),
    queryFn: () => socialApi.fetchSocialPeople(list, q || undefined),
    staleTime: 0,
    enabled,
  });

export const useSocialNotifications = () =>
  useInfiniteQuery({
    queryKey: socialQueryKeys.notifications,
    queryFn: ({ pageParam }) => socialApi.fetchSocialNotifications(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    staleTime: 0,
  });

/** Says why something was refused, in the reader's language. */
export function useSocialErrorToast() {
  const { t } = useTranslation();
  return (error: unknown) => {
    const body = error instanceof ApiError ? (error.body ?? '') : '';
    const message = body.includes('SOCIAL_HANDLE_TAKEN')
      ? t('social.errors.handleTaken', {
          defaultValue: 'That handle is taken.',
        })
      : body.includes('SOCIAL_BLOCKED_WORD')
        ? t('social.errors.blockedWord', {
            defaultValue: 'This text uses a word the server does not allow.',
          })
        : body.includes('SOCIAL_RATE_LIMITED')
          ? t('social.errors.rateLimited', {
              defaultValue: 'That is a lot in a short time. Try again later.',
            })
          : body.includes('SOCIAL_PHOTO_TIMEOUT')
            ? t('social.errors.photoTimeout', {
                defaultValue: 'A picture took too long to process. Try again.',
              })
            : body.includes('SOCIAL_POST_CHANGED')
              ? t('social.errors.postChanged', {
                  defaultValue:
                    'This post was changed since you opened it. Go back and edit it again.',
                })
              : body.includes('SOCIAL_TOO_MANY')
                ? t('social.errors.tooMany', {
                    defaultValue:
                      'A post can have up to 10 pictures and 4 diary entries.',
                  })
                : body.includes('SOCIAL_CHILD')
                  ? t('social.errors.child', {
                      defaultValue:
                        'This account can share with family or keep posts private.',
                    })
                  : body.includes('SOCIAL_THREAD_FULL')
                    ? t('social.errors.threadFull', {
                        defaultValue:
                          'This post has reached its comment limit.',
                      })
                    : t('social.errors.generic', {
                        defaultValue: 'Something went wrong. Try again.',
                      });
    Toast.show({ type: 'error', text1: message });
  };
}

/** A change that can move counts, lists and pages all at once. */
export function useSocialMutation<TInput, TResult>(
  mutationFn: (input: TInput) => Promise<TResult>,
  onSuccess?: (result: TResult) => void
) {
  const queryClient = useQueryClient();
  const onError = useSocialErrorToast();
  return useMutation({
    mutationFn,
    onSuccess: (result) => {
      onSuccess?.(result);
      return queryClient.invalidateQueries({ queryKey: socialQueryKeys.all });
    },
    onError: (error) => {
      onError(error);
      // The copy on screen is out of date.
      if (error instanceof ApiError && error.statusCode === 409) {
        void queryClient.invalidateQueries({ queryKey: socialQueryKeys.all });
      }
    },
  });
}
