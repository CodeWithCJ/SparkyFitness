import { createChatDrafts } from '@workspace/shared';

const draft = (text: string, attachments: string[] = []) => ({
  text,
  attachments,
});

it('gives each thread its own draft, once', () => {
  const drafts = createChatDrafts<ReturnType<typeof draft>>();
  drafts.keep('a', draft('half'));
  drafts.keep('b', draft('', ['meal.png']));
  drafts.keep('c', draft(''));
  expect(drafts.take('c')).toBeUndefined();
  expect(drafts.take('b')).toEqual(draft('', ['meal.png']));
  expect(drafts.take('a')).toEqual(draft('half'));
  expect(drafts.take('a')).toBeUndefined();
});

it('forgets that of a deleted chat, also when it closes only then', () => {
  const drafts = createChatDrafts<ReturnType<typeof draft>>();
  drafts.keep('a', draft('half'));
  drafts.drop('a');
  drafts.keep('a', draft('half'));
  expect(drafts.take('a')).toBeUndefined();
  // The original chat can be started again.
  drafts.keep('a', draft('new'));
  expect(drafts.take('a')).toEqual(draft('new'));
});
