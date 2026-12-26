export const socialKeys = {
  all: ['social'] as const,
  status: () => [...socialKeys.all, 'status'] as const,
  feeds: () => [...socialKeys.all, 'feed'] as const,
  feed: (scope: string, authorId?: string) =>
    [...socialKeys.feeds(), scope, authorId ?? ''] as const,
  post: (id: string) => [...socialKeys.all, 'post', id] as const,
  comments: (postId: string) =>
    [...socialKeys.all, 'comments', postId] as const,
  profile: (handle: string) => [...socialKeys.all, 'profile', handle] as const,
  people: (list: string, q = '') =>
    [...socialKeys.all, 'people', list, q] as const,
  notifications: () => [...socialKeys.all, 'notifications'] as const,
  admin: (what: string) => [...socialKeys.all, 'admin', what] as const,
  diary: (date: string) => [...socialKeys.all, 'diary', date] as const,
};
