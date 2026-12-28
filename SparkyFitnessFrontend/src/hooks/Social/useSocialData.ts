import { useEffect } from 'react';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { loadDailySummary } from '@/api/Diary/dailySummaryService';
import { getFoodEntryMealsByDate } from '@/api/Diary/foodEntryService';
import * as socialApi from '@/api/Social/socialApi';
import { socialKeys } from '@/api/keys/social';

export type {
  SocialAdminReport,
  SocialFeedScope,
  SocialListPerson,
  SocialPeopleList,
  SocialPostInput,
  SocialProfileInput,
} from '@/api/Social/socialApi';

/** The writes pages make; each is run through `useSocialMutation`. */
export const socialActions = {
  join: socialApi.join,
  updateProfile: socialApi.updateProfile,
  leave: socialApi.leave,
  follow: socialApi.follow,
  unfollow: socialApi.unfollow,
  acceptFollower: socialApi.acceptFollower,
  removeFollower: socialApi.removeFollower,
  setBlocked: socialApi.setBlocked,
  createPost: socialApi.createPost,
  updatePost: socialApi.updatePost,
  deletePost: socialApi.deletePost,
  addComment: socialApi.addComment,
  updateComment: socialApi.updateComment,
  deleteComment: socialApi.deleteComment,
  setCommentLike: socialApi.setCommentLike,
  report: socialApi.report,
  saveAdminSettings: socialApi.saveAdminSettings,
  resolveReport: socialApi.resolveReport,
};

export const useSocialPost = (id: string) =>
  useQuery({
    queryKey: socialKeys.post(id),
    queryFn: () => socialApi.getPost(id),
    retry: false,
  });

export const useSocialProfile = (handle: string) =>
  useQuery({
    queryKey: socialKeys.profile(handle),
    queryFn: () => socialApi.getProfile(handle),
    retry: false,
  });

export const useSocialPeople = (
  list: socialApi.SocialPeopleList,
  search?: string,
  enabled = true
) =>
  useQuery({
    queryKey: socialKeys.people(list, search),
    queryFn: () => socialApi.listPeople(list, search),
    enabled,
  });

export const useSocialComments = (postId: string) =>
  useQuery({
    queryKey: socialKeys.comments(postId),
    queryFn: () => socialApi.getComments(postId),
  });

/** Rows shown are marked read; they keep their highlight until next time. */
export const useSocialNotifications = () => {
  const queryClient = useQueryClient();
  const notifications = useInfiniteQuery({
    queryKey: socialKeys.notifications(),
    queryFn: ({ pageParam }) => socialApi.getNotifications(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    staleTime: 0,
  });
  const unread = (notifications.data?.pages ?? [])
    .flatMap((page) => page.items)
    .filter((item) => !item.read)
    .map((item) => item.id)
    .join(',');
  useEffect(() => {
    if (!unread) return;
    void socialApi
      .markNotificationsRead(unread.split(','))
      .then(() =>
        queryClient.invalidateQueries({ queryKey: socialKeys.status() })
      )
      .catch(() => {
        // The badge stays; the next visit tries again.
      });
  }, [unread, queryClient]);
  return notifications;
};

/** What the diary picker offers for one day. */
export const useShareableDiary = (date: string, enabled: boolean) =>
  useQuery({
    queryKey: socialKeys.diary(date),
    queryFn: async () => {
      const [summary, meals] = await Promise.all([
        loadDailySummary(date),
        getFoodEntryMealsByDate(date),
      ]);
      return { summary, meals };
    },
    enabled,
    staleTime: 0,
  });

export const useSocialAdminSettings = () =>
  useQuery({
    queryKey: socialKeys.admin('settings'),
    queryFn: socialApi.getAdminSettings,
  });

export const useSocialAdminReports = () =>
  useQuery({
    queryKey: socialKeys.admin('reports'),
    queryFn: socialApi.getAdminReports,
  });
