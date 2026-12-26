import { apiCall } from '@/api/api';
import type {
  SavedSocialPost,
  SocialAdminSettings,
  SocialAttachmentRequest,
  SocialAudience,
  SocialComment,
  SocialCommentBody,
  SocialNotification,
  SocialOwnProfile,
  SocialPage,
  SocialPerson,
  SocialPost,
  SocialProfile,
  SocialReportBody,
  SocialStatus,
  UpdateSocialPostInput,
  SocialFollowState,
} from '@workspace/shared';

export type SocialFeedScope =
  'following' | 'everyone' | 'saved' | 'liked' | 'commented' | 'author';
export type SocialPeopleList =
  'search' | 'followers' | 'following' | 'requests' | 'blocked' | 'muted';
export type SocialListPerson = SocialPerson & { following: SocialFollowState };

export interface SocialProfileInput {
  handle: string;
  display_name: string;
  bio?: string | null;
  default_audience?: SocialAudience;
  open_follow?: boolean;
  hide_nutrition?: boolean;
}

export interface SocialPostInput {
  client_id: string;
  audience: SocialAudience;
  body: string;
  place?: { name: string } | null;
  attachments: SocialAttachmentRequest[];
  photo_alt_texts: (string | null)[];
  repost_of?: string;
}

export interface SocialAdminReport {
  id: string;
  reason: string;
  details: string | null;
  content_excerpt: string | null;
  status: string;
  post_id: string | null;
  comment_id: string | null;
  created_at: string;
  reporter_handle: string | null;
  photo_ids: string[];
  target_handle: string | null;
  target_name: string | null;
}

const BASE = '/v2/social';
const query = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

// Callers show their own error text, so apiCall raises no toast.
const get = <T>(path: string): Promise<T> =>
  apiCall(`${BASE}${path}`, { method: 'GET', suppressErrorToast: true });
const send = <T>(
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown
): Promise<T> =>
  apiCall(`${BASE}${path}`, { method, body, suppressErrorToast: true });

export const getStatus = () => get<SocialStatus>('/status');
export const join = (input: SocialProfileInput) =>
  send<SocialOwnProfile>('POST', '/profile', {
    ...input,
    accept_rules: true,
  });
export const updateProfile = (input: SocialProfileInput) =>
  send<SocialOwnProfile>('PUT', '/profile', input);
export const leave = () => send<void>('DELETE', '/profile');
export const getProfile = (handle: string) =>
  get<SocialProfile>(`/profiles/${encodeURIComponent(handle)}`);
export const listPeople = (list: SocialPeopleList, q?: string) =>
  get<SocialListPerson[]>(`/people${query({ list, q })}`);

export const follow = (id: string) =>
  send<{ following: SocialFollowState }>('POST', `/follows/${id}`);
export const unfollow = (id: string) => send<void>('DELETE', `/follows/${id}`);
export const acceptFollower = (id: string) =>
  send<void>('POST', `/followers/${id}/accept`);
export const removeFollower = (id: string) =>
  send<void>('DELETE', `/followers/${id}`);
export const setBlocked = (id: string, kind: 'block' | 'mute', on: boolean) =>
  send<void>(
    on ? 'PUT' : 'DELETE',
    `/${kind === 'block' ? 'blocks' : 'mutes'}/${id}`
  );

export const getFeed = (
  scope: SocialFeedScope,
  cursor?: string,
  authorId?: string
) =>
  get<SocialPage<SocialPost>>(
    `/feed${query({ scope, cursor, author_id: authorId })}`
  );
export const getPost = (id: string) => get<SocialPost>(`/posts/${id}`);
/** Without photos it is sent as JSON, which waits for no upload place. */
const savePost = (
  method: 'POST' | 'PUT',
  path: string,
  input: SocialPostInput | UpdateSocialPostInput,
  photos: File[]
): Promise<SavedSocialPost> => {
  if (photos.length === 0) return send<SavedSocialPost>(method, path, input);
  const form = new FormData();
  form.append('data', JSON.stringify(input));
  for (const photo of photos) form.append('photos', photo);
  return apiCall(`${BASE}${path}`, {
    method,
    body: form,
    isFormData: true,
    suppressErrorToast: true,
  });
};
export const createPost = (input: SocialPostInput, photos: File[]) =>
  savePost('POST', '/posts', input, photos);
export const updatePost = (
  id: string,
  input: UpdateSocialPostInput,
  photos: File[]
) => savePost('PUT', `/posts/${id}`, input, photos);
export const deletePost = (id: string) => send<void>('DELETE', `/posts/${id}`);
export const setPostFlag = (id: string, flag: 'like' | 'save', on: boolean) =>
  send<void>(on ? 'PUT' : 'DELETE', `/posts/${id}/${flag}`);

export const getComments = (postId: string) =>
  get<SocialPage<SocialComment>>(`/posts/${postId}/comments`);
export const addComment = (postId: string, input: SocialCommentBody) =>
  send<SocialComment>('POST', `/posts/${postId}/comments`, input);
export const updateComment = (id: string, body: string) =>
  send<SocialComment>('PUT', `/comments/${id}`, { body });
export const deleteComment = (id: string) =>
  send<void>('DELETE', `/comments/${id}`);
export const setCommentLike = (id: string, on: boolean) =>
  send<void>(on ? 'PUT' : 'DELETE', `/comments/${id}/like`);

export const getNotifications = (cursor?: string) =>
  get<SocialPage<SocialNotification>>(`/notifications${query({ cursor })}`);
/** The server takes at most 200 ids a request. */
export const markNotificationsRead = async (ids: string[]) => {
  for (let i = 0; i < ids.length; i += 200) {
    await send<void>('POST', '/notifications/read', {
      ids: ids.slice(i, i + 200),
    });
  }
};
export const report = (input: SocialReportBody) =>
  send<void>('POST', '/reports', input);

export const getAdminSettings = () =>
  get<SocialAdminSettings>('/admin/settings');
export const saveAdminSettings = (settings: SocialAdminSettings) =>
  send<SocialAdminSettings>('PUT', '/admin/settings', settings);
export const getAdminReports = () => get<SocialAdminReport[]>('/admin/reports');
export const resolveReport = (
  id: string,
  status: 'resolved' | 'dismissed',
  hideContent: boolean
) =>
  send<void>('POST', `/admin/reports/${id}`, {
    status,
    hide_content: hideContent,
  });
