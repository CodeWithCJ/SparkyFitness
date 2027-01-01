import i18n from 'i18next';
import translations from '../../../../public/locales/en/translation.json';
beforeAll(() =>
  i18n.addResourceBundle('en', 'translation', translations, true, true)
);
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import SparkyChat from '@/pages/Chat/SparkyChat';

jest.mock('@/pages/Chat/SparkyChatInterface', () => ({
  __esModule: true,
  // A thread keeps what it mounted with, as the real one does.
  default: function Thread(props: {
    chatId: string | null | undefined;
    onStartChat: () => Promise<string>;
    onReload: () => void;
    takeDraft: () => object | undefined;
    keepDraft: (draft: object) => void;
  }) {
    const { useLayoutEffect, useRef, useState } =
      jest.requireActual<typeof import('react')>('react');
    const [mountedWith] = useState(String(props.chatId));
    mockThread = props;
    // What is in the composer is kept as the thread closes.
    const { keepDraft } = props;
    const onClose = useRef(() => {});
    useLayoutEffect(() => {
      onClose.current = () => {
        if (mockUnsent) keepDraft(mockUnsent);
        mockUnsent = undefined;
      };
    });
    useLayoutEffect(() => () => onClose.current(), []);
    return <div data-testid="thread">{mountedWith}</div>;
  },
}));
let mockThread: {
  chatId: string | null | undefined;
  onStartChat: () => Promise<string>;
  onReload: () => void;
  takeDraft: () => object | undefined;
  keepDraft: (draft: object) => void;
};
let mockUnsent: object | undefined;
let mockCoachId: string | null = null;
let mockIsOpen = true;
jest.mock('@/contexts/ChatbotVisibilityContext', () => ({
  useChatbotVisibility: () => ({
    isChatOpen: mockIsOpen,
    closeChat: jest.fn(),
    activeCoachId: mockCoachId,
    setActiveCoachId: jest.fn(),
  }),
}));
const ago = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();
const chats = [
  { id: 'training', title: '10K training', last_message_at: ago(2) },
  { id: null, title: 'Before my run', last_message_at: ago(30) },
];
let mockChats: { data?: typeof chats; isFetching: boolean; isFetched: boolean };
const mockDelete = jest.fn((_id: unknown, on: { onSuccess: () => void }) =>
  on.onSuccess()
);
const mockCreate = jest.fn();
jest.mock('@/hooks/AI/useSparkyChats', () => ({
  useSparkyChatsQuery: () => mockChats,
  useCreateSparkyChat: () => ({ mutateAsync: mockCreate }),
  useRenameSparkyChat: () => ({ mutate: jest.fn() }),
  useDeleteSparkyChat: () => ({ mutate: mockDelete, isPending: false }),
}));
const mockRotate = jest.fn();
jest.mock('@/utils/chatConversationId', () => ({
  chatConversationKey: (userId: string, threadId: string | null) =>
    `${userId}:${threadId}`,
  rotateChatConversationId: (key: string) => mockRotate(key),
}));
const mockClearCoach = jest.fn(
  (_profile: string, _id: string, on: { onSuccess: () => void }) =>
    on.onSuccess()
);
jest.mock('@/hooks/Coaches/useCoaches', () => ({
  useCoachesAvailable: () => mockCoachId !== null,
  useCoachSettings: () => ({
    data: {
      coaches: [
        { id: 'coach-1', name: 'Rex', builtin_key: null, enabled: true },
      ],
    },
  }),
  useClearCoachThread: (profileId: string) => ({
    mutate: (id: string, on: { onSuccess: () => void }) =>
      mockClearCoach(profileId, id, on),
    isPending: false,
  }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'me' } }),
}));

let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    activeUserId: mockActingOnBehalf ? 'family-member' : 'me',
    isActingOnBehalf: mockActingOnBehalf,
  }),
}));

const services = [
  { id: 'mine-1', service_name: 'Mine one', is_active: true },
  { id: 'mine-2', service_name: 'Mine two', is_active: true },
];
jest.mock('@/hooks/AI/useAIServiceSettings', () => ({
  useAIServices: () => ({ data: services }),
  useActiveAIService: () => ({ data: services[0] }),
  useUserAIPreferences: () => ({
    data: { active_ai_service_id: 'mine-1', auto_clear_history: 'never' },
  }),
  useUpdateUserAIPreferences: () => ({ mutate: jest.fn() }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockUnsent = undefined;
  mockCoachId = null;
  mockIsOpen = true;
  mockActingOnBehalf = false;
  mockChats = { data: chats, isFetching: false, isFetched: true };
});
// The list is placed on the page a moment after it opens.
afterEach(() => act(async () => {}));

describe('SparkyChat provider picker', () => {
  beforeEach(() => {
    mockActingOnBehalf = false;
  });

  it('offers a choice of provider in your own account', () => {
    render(<SparkyChat />);

    expect(screen.getByRole('combobox')).toBeInTheDocument();
  });

  // The picker saves to the account's preferences, which after a switch are the
  // family member's; chat keeps using your own active service.
  it("hides the picker in a family member's account but keeps the chat", () => {
    mockActingOnBehalf = true;

    render(<SparkyChat />);

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByText('Sparky AI Coach')).toBeInTheDocument();
  });
});

const thread = () => screen.getByTestId('thread').textContent;
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

describe('which chat is on screen', () => {
  it('waits for the list, then opens the chat used last and stays there', () => {
    mockChats = { data: undefined, isFetching: true, isFetched: false };
    const view = render(<SparkyChat />);
    expect(screen.queryByTestId('thread')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading...');

    mockChats = { data: chats, isFetching: false, isFetched: true };
    view.rerender(<SparkyChat />);
    expect(thread()).toBe('training');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    mockChats = { ...mockChats, data: [...chats].reverse() };
    view.rerender(<SparkyChat />);
    expect(thread()).toBe('training');
  });

  it('opens the original chat when there are none, or none loaded', () => {
    mockChats = { data: undefined, isFetching: false, isFetched: true };
    render(<SparkyChat />);
    expect(thread()).toBe('null');
  });

  it('opens the last chat of the profile switched to', () => {
    const view = render(<SparkyChat />);
    mockActingOnBehalf = true;
    mockChats = { ...mockChats, data: [chats[1]!] };
    view.rerender(<SparkyChat />);
    expect(thread()).toBe('null');
  });

  it('opens the chat used last again when the panel opens again', () => {
    const view = render(<SparkyChat />);
    expect(thread()).toBe('training');
    mockIsOpen = false;
    view.rerender(<SparkyChat />);

    mockIsOpen = true;
    mockChats = { ...mockChats, data: [...chats].reverse() };
    view.rerender(<SparkyChat />);
    expect(thread()).toBe('null');
  });

  it('opens a chat from the list', async () => {
    render(<SparkyChat />);
    await press('10K training');
    const row = screen.getAllByRole('listitem')[1]!;
    fireEvent.click(within(row).getAllByRole('button')[0]!);
    expect(thread()).toBe('null');
    expect(
      screen.getByRole('button', { name: 'Before my run' })
    ).toBeInTheDocument();
  });

  it('keeps a new chat on screen while its first message saves it', async () => {
    mockCreate.mockResolvedValue({ id: 'race' });
    render(<SparkyChat />);
    await press('New');
    expect(thread()).toBe('undefined');
    expect(screen.getByRole('button', { name: 'Delete chat' })).toBeDisabled();
    expect(mockCreate).not.toHaveBeenCalled();

    await act(async () => {
      expect(await mockThread.onStartChat()).toBe('race');
    });
    // The same mounted thread, which now knows its chat.
    expect(thread()).toBe('undefined');
    expect(mockThread.chatId).toBe('race');
  });

  it('does not go back to a chat that was saved after another was opened', async () => {
    let saved: (chat: { id: string }) => void = () => {};
    mockCreate.mockReturnValue(new Promise((resolve) => (saved = resolve)));
    render(<SparkyChat />);
    await press('New');
    const starting = mockThread.onStartChat();
    await press('New chat');
    fireEvent.click(
      within(screen.getAllByRole('listitem')[0]!).getAllByRole('button')[0]!
    );
    await act(async () => {
      saved({ id: 'race' });
      await starting;
    });
    expect(mockThread.chatId).toBe('training');
  });
});

describe('the trash button', () => {
  it('deletes only the open chat, after asking, then opens a new one', async () => {
    render(<SparkyChat />);
    await press('Delete chat');
    const dialog = screen.getByRole('alertdialog', {
      name: 'Delete this chat?',
    });
    expect(dialog).toHaveTextContent('“10K training”');
    fireEvent.click(within(dialog).getByText('Cancel'));
    expect(mockDelete).not.toHaveBeenCalled();

    await press('Delete chat');
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByText('Delete')
      );
    });
    expect(mockDelete).toHaveBeenCalledWith('training', expect.anything());
    expect(mockRotate).toHaveBeenCalledWith('me:training');
    expect(thread()).toBe('undefined');
  });

  it("clears only the open coach's messages", async () => {
    mockCoachId = 'coach-1';
    render(<SparkyChat />);
    expect(
      screen.queryByRole('button', { name: 'New' })
    ).not.toBeInTheDocument();
    await press('Clear chat');
    const dialog = screen.getByRole('alertdialog', {
      name: 'Clear this chat?',
    });
    expect(dialog).toHaveTextContent('Rex');
    await act(async () => {
      fireEvent.click(within(dialog).getByText('Clear'));
    });
    expect(mockClearCoach).toHaveBeenCalledWith(
      'me',
      'coach-1',
      expect.anything()
    );
    expect(mockRotate).toHaveBeenCalledWith('me:coach-1');
    expect(mockDelete).not.toHaveBeenCalled();
  });
});

it('keeps the open chat when another one is deleted from the list', async () => {
  render(<SparkyChat />);
  await press('10K training');
  fireEvent.keyDown(
    screen.getByRole('button', { name: 'Options for Before my run' }),
    { key: 'Enter' }
  );
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
  await act(async () => {
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByText('Delete')
    );
  });
  expect(mockDelete).toHaveBeenCalledWith(null, expect.anything());
  expect(thread()).toBe('training');
});

it('leaves the thread alone that was opened while another was deleted', async () => {
  let deleted: () => void = () => {};
  mockDelete.mockImplementationOnce((_id, on) => {
    deleted = on.onSuccess;
  });
  render(<SparkyChat />);
  await press('Delete chat');
  await act(async () => {
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByText('Delete')
    );
  });
  await press('10K training');
  fireEvent.click(
    within(screen.getAllByRole('listitem')[1]!).getAllByRole('button')[0]!
  );
  expect(thread()).toBe('null');
  await act(async () => deleted());
  expect(thread()).toBe('null');
});

it('keeps what was not sent for each chat', async () => {
  const draft = (text: string) => ({ text, attachments: [] });
  const openRow = async (row: number) => {
    await press(screen.getByRole('button', { expanded: false }).textContent!);
    fireEvent.click(
      within(screen.getAllByRole('listitem')[row]!).getAllByRole('button')[0]!
    );
  };
  render(<SparkyChat />);
  // As a thread does when it closes, and the next one when it opens.
  mockThread.keepDraft(draft('for the training'));
  await press('New');
  expect(mockThread.takeDraft()).toBeUndefined();
  mockThread.keepDraft(draft('for a new one'));
  await openRow(0);
  expect(mockThread.takeDraft()).toEqual(draft('for the training'));
  expect(mockThread.takeDraft()).toBeUndefined();
  await press('New');
  expect(mockThread.takeDraft()).toEqual(draft('for a new one'));
});

describe('a chat that is still being saved for its first message', () => {
  const draft = { text: 'and a follow-up', attachments: [] };
  const start = async () => {
    let finish: { saved: (chat: { id: string }) => void; failed: () => void };
    mockCreate.mockReturnValue(
      new Promise((resolve, reject) => {
        finish = { saved: resolve, failed: () => reject(new Error('offline')) };
      })
    );
    const view = render(<SparkyChat />);
    await press('New');
    const starting = mockThread.onStartChat().catch(() => {});
    return { ...view, starting, finish: finish! };
  };

  it('keeps what was typed after it, also when it was left', async () => {
    const { starting, finish } = await start();
    mockUnsent = draft;
    await press('New chat');
    fireEvent.click(
      within(screen.getAllByRole('listitem')[0]!).getAllByRole('button')[0]!
    );
    mockChats = {
      ...mockChats,
      data: [{ id: 'race', title: 'Race', last_message_at: ago(0) }, ...chats],
    };
    await act(async () => {
      finish.saved({ id: 'race' });
      await starting;
    });
    await press('New');
    expect(mockThread.takeDraft()).toBeUndefined();
    await press('New chat');
    fireEvent.click(
      within(screen.getAllByRole('listitem')[0]!).getAllByRole('button')[0]!
    );
    expect(mockThread.chatId).toBe('race');
    expect(mockThread.takeDraft()).toEqual(draft);
  });

  it('gives what was typed back to New when it cannot be saved', async () => {
    const { starting, finish } = await start();
    mockThread.keepDraft(draft);
    await act(async () => {
      finish.failed();
      await starting;
    });
    expect(mockThread.takeDraft()).toEqual(draft);
  });

  it('shows what was typed again when its thread is loaded again', async () => {
    const { starting, finish } = await start();
    mockThread.keepDraft(draft);
    await act(async () => mockThread.onReload());
    expect(mockThread.takeDraft()).toEqual(draft);
    await act(async () => {
      finish.saved({ id: 'race' });
      await starting;
    });
  });

  it('does not mix it with a second one after the panel was closed', async () => {
    const { rerender, starting, finish } = await start();
    mockThread.keepDraft(draft);
    mockIsOpen = false;
    rerender(<SparkyChat />);
    mockIsOpen = true;
    rerender(<SparkyChat />);
    await press('New');
    mockCreate.mockReturnValue(new Promise(() => {}));
    void mockThread.onStartChat();
    mockThread.keepDraft({ text: 'for the second', attachments: [] });
    mockChats = {
      ...mockChats,
      data: [{ id: 'race', title: 'Race', last_message_at: ago(0) }, ...chats],
    };
    await act(async () => {
      finish.saved({ id: 'race' });
      await starting;
    });
    rerender(<SparkyChat />);
    await press('New chat');
    fireEvent.click(
      within(screen.getAllByRole('listitem')[0]!).getAllByRole('button')[0]!
    );
    expect(mockThread.chatId).toBe('race');
    expect(mockThread.takeDraft()).toEqual(draft);
  });

  it('is not taken for the one opened after a look at a coach', async () => {
    const { rerender, starting, finish } = await start();
    mockCoachId = 'coach-1';
    rerender(<SparkyChat />);
    mockCoachId = null;
    rerender(<SparkyChat />);
    await act(async () => {
      finish.saved({ id: 'race' });
      await starting;
    });
    // This thread would save another chat with its next message.
    expect(thread()).toBe('undefined');
    expect(mockThread.chatId).toBeUndefined();
  });

  it('is not taken for the one that answers with another provider', async () => {
    const { rerender, starting, finish } = await start();
    mockUnsent = draft;
    Element.prototype.scrollIntoView = jest.fn();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    fireEvent.click(screen.getByRole('option', { name: 'Mine two' }));
    await act(async () => {
      finish.saved({ id: 'race' });
      await starting;
    });
    expect(thread()).toBe('undefined');
    expect(mockThread.chatId).toBeUndefined();
    // What was typed after the first message went with its chat.
    expect(mockThread.takeDraft()).toBeUndefined();
    mockChats = {
      ...mockChats,
      data: [{ id: 'race', title: 'Race', last_message_at: ago(0) }, ...chats],
    };
    rerender(<SparkyChat />);
    await press('New chat');
    fireEvent.click(
      within(screen.getAllByRole('listitem')[0]!).getAllByRole('button')[0]!
    );
    expect(mockThread.chatId).toBe('race');
    expect(mockThread.takeDraft()).toEqual(draft);
  });
});

it('closes the question about a chat when the profile is switched', async () => {
  const { rerender } = render(<SparkyChat />);
  await press('Delete chat');
  expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  mockActingOnBehalf = true;
  rerender(<SparkyChat />);
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

it('deletes nothing in the other profile while the question fades out', async () => {
  const original = window.getComputedStyle;
  // jsdom runs no animations; with one, the question stays until it ends.
  const styles = jest
    .spyOn(window, 'getComputedStyle')
    .mockImplementation((element, pseudo) => {
      const style = original.call(window, element, pseudo);
      Object.defineProperty(style, 'animationName', {
        configurable: true,
        get: () =>
          element.getAttribute('data-state') === 'closed' ? 'exit' : 'enter',
      });
      return style;
    });
  try {
    const { rerender, unmount } = render(<SparkyChat />);
    await press('Delete chat');
    mockActingOnBehalf = true;
    rerender(<SparkyChat />);
    const question = screen.getByRole('alertdialog', { hidden: true });
    fireEvent.click(
      within(question).getByRole('button', { name: 'Delete', hidden: true })
    );
    expect(mockDelete).not.toHaveBeenCalled();
    unmount();
  } finally {
    styles.mockRestore();
  }
});
