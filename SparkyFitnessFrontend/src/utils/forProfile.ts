/**
 * Names the profile a chat request is for. Every profile has an original chat,
 * so after a switch in another tab it would act on the other one's.
 */
export const forProfile = (profileId: string): Record<string, string> =>
  profileId ? { 'x-on-behalf-of-user-id': profileId } : {};
