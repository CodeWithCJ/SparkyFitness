import { File } from 'expo-file-system';
import type {
  SavedSocialPost,
  SocialAttachmentRequest,
  SocialAudience,
  SocialComment,
  SocialCommentBody,
  SocialFollowState,
  SocialNotification,
  SocialOwnProfile,
  SocialPage,
  SocialPerson,
  SocialPost,
  SocialProfile,
  SocialReportBody,
  SocialStatus,
  UpdateSocialPostInput,
} from '@workspace/shared';
import { getActiveServerConfig, proxyHeadersToRecord } from '../storage';
import { apiFetch } from './apiClient';
import { getAuthHeaders, notifySessionExpired } from './authService';
import { ApiError } from './errors';
import { UPLOAD_TIMEOUT_MS, fetchWithTimeout } from '../../utils/concurrency';
import { normalizeUrl } from '../../utils/serverUrl';

const SERVICE = 'Social API';
const BASE = '/api/v2/social';

export type SocialFeedScope =
  'following' | 'everyone' | 'saved' | 'liked' | 'commented' | 'author';
export type SocialPeopleList =
  'search' | 'followers' | 'following' | 'requests' | 'blocked' | 'muted';
export type SocialListPerson = SocialPerson & { following: SocialFollowState };

export interface SocialPostInput {
  client_id: string;
  audience: SocialAudience;
  body: string;
  place?: { name: string } | null;
  attachments: SocialAttachmentRequest[];
  photo_alt_texts: (string | null)[];
  repost_of?: string;
}

const get = <T>(path: string, operation: string): Promise<T> =>
  apiFetch<T>({
    endpoint: `${BASE}${path}`,
    serviceName: SERVICE,
    operation,
  });

// Posts and comments are personal text: keep the server's answer out of the log.
const send = <T>(
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  operation: string,
  body?: unknown
): Promise<T> =>
  apiFetch<T>({
    endpoint: `${BASE}${path}`,
    serviceName: SERVICE,
    operation,
    method,
    body,
    logResponseBody: false,
  });

const id = encodeURIComponent;

/** A server from before Social answers 404, which reads as off. */
export const fetchSocialStatus = async (): Promise<SocialStatus | null> => {
  try {
    return await get<SocialStatus>('/status', 'fetch status');
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404) return null;
    throw error;
  }
};

export const joinSocial = (input: { handle: string; display_name: string }) =>
  send<SocialOwnProfile>('POST', '/profile', 'join', {
    ...input,
    accept_rules: true,
  });
export const updateSocialProfile = (input: {
  handle: string;
  display_name: string;
  bio: string | null;
  open_follow: boolean;
  hide_nutrition: boolean;
}) => send<SocialOwnProfile>('PUT', '/profile', 'update profile', input);
export const leaveSocial = () => send<void>('DELETE', '/profile', 'leave');
export const fetchSocialProfile = (handle: string) =>
  get<SocialProfile>(`/profiles/${id(handle)}`, 'fetch profile');
export const fetchSocialPeople = (list: SocialPeopleList, q?: string) =>
  get<SocialListPerson[]>(
    `/people?${new URLSearchParams({ list, ...(q ? { q } : {}) })}`,
    'fetch people'
  );

export const followPerson = (userId: string) =>
  send<void>('POST', `/follows/${id(userId)}`, 'follow');
export const unfollowPerson = (userId: string) =>
  send<void>('DELETE', `/follows/${id(userId)}`, 'unfollow');
export const acceptFollower = (userId: string) =>
  send<void>('POST', `/followers/${id(userId)}/accept`, 'accept follower');
export const removeFollower = (userId: string) =>
  send<void>('DELETE', `/followers/${id(userId)}`, 'remove follower');
export const setPersonBlocked = (
  userId: string,
  kind: 'block' | 'mute',
  on: boolean
) =>
  send<void>(
    on ? 'PUT' : 'DELETE',
    `/${kind === 'block' ? 'blocks' : 'mutes'}/${id(userId)}`,
    kind
  );

export const fetchSocialFeed = (
  scope: SocialFeedScope,
  cursor?: string,
  authorId?: string
) =>
  get<SocialPage<SocialPost>>(
    `/feed?${new URLSearchParams({
      scope,
      ...(cursor ? { cursor } : {}),
      ...(authorId ? { author_id: authorId } : {}),
    })}`,
    'fetch feed'
  );
export const fetchSocialPost = (postId: string) =>
  get<SocialPost>(`/posts/${id(postId)}`, 'fetch post');

/** Multipart, so photos go with the post. `apiFetch` only sends JSON. */
const savePost = async (
  method: 'POST' | 'PUT',
  path: string,
  operation: string,
  input: SocialPostInput | UpdateSocialPostInput,
  photoUris: string[]
): Promise<SavedSocialPost> => {
  // Without photos it is sent as JSON, which waits for no upload place. A diary
  // picture is still processed, so it gets as long as an upload.
  if (photoUris.length === 0) {
    return apiFetch<SavedSocialPost>({
      endpoint: `${BASE}${path}`,
      serviceName: SERVICE,
      operation,
      method,
      body: input,
      timeoutMs: UPLOAD_TIMEOUT_MS,
      logResponseBody: false,
    });
  }
  const config = await getActiveServerConfig();
  if (!config) throw new Error('Server configuration not found.');
  const baseUrl = normalizeUrl(config.url);
  if (!__DEV__ && baseUrl.toLowerCase().startsWith('http://')) {
    throw new Error('HTTPS is required for server connections.');
  }
  const form = new FormData();
  form.append('data', JSON.stringify(input));
  for (const uri of photoUris) form.append('photos', new File(uri));
  const response = await fetchWithTimeout(
    `${baseUrl}${BASE}${path}`,
    {
      method,
      headers: {
        ...proxyHeadersToRecord(config.proxyHeaders),
        ...getAuthHeaders(config),
      },
      body: form,
    },
    UPLOAD_TIMEOUT_MS
  );
  if (!response.ok) {
    if (response.status === 401 && config.authType === 'session') {
      notifySessionExpired(config.id);
    }
    const text = await response.text();
    throw new ApiError(
      `Server error: ${response.status} - ${text}`,
      response.status,
      text
    );
  }
  return response.json();
};

export const createSocialPost = (input: SocialPostInput, photoUris: string[]) =>
  savePost('POST', '/posts', 'create post', input, photoUris);
export const updateSocialPost = (
  postId: string,
  input: UpdateSocialPostInput,
  photoUris: string[]
) => savePost('PUT', `/posts/${id(postId)}`, 'edit post', input, photoUris);

export const deleteSocialPost = (postId: string) =>
  send<void>('DELETE', `/posts/${id(postId)}`, 'delete post');
export const setSocialPostFlag = (
  postId: string,
  flag: 'like' | 'save',
  on: boolean
) => send<void>(on ? 'PUT' : 'DELETE', `/posts/${id(postId)}/${flag}`, flag);

export const fetchSocialComments = (postId: string) =>
  get<SocialPage<SocialComment>>(
    `/posts/${id(postId)}/comments`,
    'fetch comments'
  );
export const addSocialComment = (postId: string, input: SocialCommentBody) =>
  send<SocialComment>(
    'POST',
    `/posts/${id(postId)}/comments`,
    'add comment',
    input
  );
export const deleteSocialComment = (commentId: string) =>
  send<void>('DELETE', `/comments/${id(commentId)}`, 'delete comment');

export const fetchSocialNotifications = (cursor?: string) =>
  get<SocialPage<SocialNotification>>(
    `/notifications${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`,
    'fetch notifications'
  );
/** The server takes at most 200 ids a request. */
export const markSocialNotificationsRead = async (ids: string[]) => {
  for (let i = 0; i < ids.length; i += 200) {
    await send<void>('POST', '/notifications/read', 'mark read', {
      ids: ids.slice(i, i + 200),
    });
  }
};
export const reportSocial = (input: SocialReportBody) =>
  send<void>('POST', '/reports', 'report', input);
