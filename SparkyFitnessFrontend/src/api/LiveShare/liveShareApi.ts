import { apiCall } from '@/api/api';
import { liveShareViewSchema, type LiveShareView } from '@workspace/shared';

/** Null when the link does not work: unknown, stopped and expired look alike. */
export const viewLiveShare = async (
  token: string
): Promise<LiveShareView | null> => {
  // In the body, so the token never lands in a URL that gets logged.
  const response: unknown = await apiCall('/v2/live-share-public/view', {
    method: 'POST',
    body: { token },
    suppress404Toast: true,
    suppressErrorToast: true,
  });
  return response === null ? null : liveShareViewSchema.parse(response);
};
