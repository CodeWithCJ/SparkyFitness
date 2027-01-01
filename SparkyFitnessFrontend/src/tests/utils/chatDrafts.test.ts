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

it('adds to a draft that is there already', () => {
  const drafts = createChatDrafts<ReturnType<typeof draft>>();
  drafts.keep('a', draft('half'));
  drafts.keep('a', draft('other', ['meal.png']));
  expect(drafts.take('a')).toEqual(draft('half\nother', ['meal.png']));
});

it('moves the draft of a chat that got its ID, after one already there', () => {
  const drafts = createChatDrafts<ReturnType<typeof draft>>();
  drafts.keep('saving', draft('half'));
  drafts.move('saving', 'a');
  drafts.move('saving', 'a');
  drafts.keep('saving', draft('other', ['meal.png']));
  drafts.move('saving', 'a');
  expect(drafts.take('saving')).toBeUndefined();
  expect(drafts.take('a')).toEqual(draft('half\nother', ['meal.png']));
});
