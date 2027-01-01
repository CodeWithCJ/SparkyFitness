import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  AssistantChatTransport,
  useChatRuntime,
} from '@assistant-ui/react-ai-sdk';
import SparkyChatInterface from '@/pages/Chat/SparkyChatInterface';

const mockMarkRead = jest.fn();
const startChat = jest.fn();
const reload = jest.fn();
const mockTakeDraft = jest.fn();
const mockKeepDraft = jest.fn();
const mockComposer = {
  getState: () => ({ text: 'half a thought', attachments: [] }),
  setText: jest.fn(),
  addAttachment: jest.fn(),
};
const mockEndTurn = jest.fn();
const mockToast = jest.fn();
let mockCoachId: string | null = 'coach-1';
const mockUseHistory = jest.fn((..._args: unknown[]) => mockHistory);
let mockHistory: {
  data?: unknown[];
  dataUpdatedAt: number;
  isError?: boolean;
  refetch?: () => void;
};

jest.mock('@workspace/shared', () => ({
  ...jest.requireActual<typeof import('@workspace/shared')>(
    '@workspace/shared'
  ),
  chatApprovalResponsesReady: jest.fn(),
  savedChatMessageMetadata: () => undefined,
}));
jest.mock('@assistant-ui/react-ai-sdk', () => ({
  AssistantChatTransport: jest.fn(),
  useChatRuntime: jest.fn(() => ({ thread: { composer: mockComposer } })),
}));
jest.mock('@/components/thread', () => ({ Thread: () => null }));
jest.mock('@/components/ai/FoodAssistantState', () => ({
  FoodAssistantState: () => null,
}));
jest.mock('@/utils/imageResize', () => ({ resizeImageBase64: jest.fn() }));
jest.mock('@/utils/chatConversationId', () => ({
  chatConversationKey: (userId: string, threadId: string | null) =>
    `${userId}:${threadId}`,
  getChatConversationId: async (key: string) => `conversation ${key}`,
}));
jest.mock('@/lib/utils', () => ({
  ...jest.requireActual('@/lib/utils'),
  formatDateToYYYYMMDD: () => '2026-12-28',
}));
jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'me' } }),
}));
jest.mock('@/hooks/AI/useAIServiceSettings', () => ({
  useActiveAIService: () => ({ data: null, isLoading: false }),
}));
jest.mock('@/hooks/AI/useSparkyChat', () => ({
  useChatPreferencesQuery: () => ({ data: undefined, isLoading: false }),
  useEndChatTurn: () => mockEndTurn,
  useChatHistoryQuery: (...args: unknown[]) => mockUseHistory(...args),
}));
jest.mock('@/hooks/Coaches/useCoaches', () => ({
  useCoachesAvailable: () => true,
  useMarkCoachThreadRead: () => ({ mutate: mockMarkRead }),
}));
jest.mock('@/contexts/ChatToolCategoriesContext', () => ({
  useChatToolCategories: () => ({
    getSelected: jest.fn(),
    setActiveService: jest.fn(),
    hasCustomSelection: false,
  }),
}));
jest.mock('@/contexts/ChatbotVisibilityContext', () => ({
  useChatbotVisibility: () => ({ activeCoachId: mockCoachId }),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'me' }),
}));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

const message = (id: string) => ({ id, content: 'Hi', isUser: false });

describe('SparkyChatInterface marking a coach thread read', () => {
  beforeEach(() => {
    mockMarkRead.mockClear();
    mockCoachId = 'coach-1';
    mockHistory = {
      data: [message('m1'), message('m2')],
      dataUpdatedAt: Infinity,
    };
  });

  it('waits for the messages, then marks up to the newest one', () => {
    // What it had before a change, still cached.
    mockHistory = { data: [message('old')], dataUpdatedAt: 0 };
    const view = render(
      <SparkyChatInterface
        chatId={null}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect(mockMarkRead).not.toHaveBeenCalled();

    mockHistory = {
      data: [message('m1'), message('m2')],
      dataUpdatedAt: Infinity,
    };
    view.rerender(
      <SparkyChatInterface
        chatId={null}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect(mockMarkRead).toHaveBeenCalledTimes(1);
    expect(mockMarkRead).toHaveBeenCalledWith({
      coachId: 'coach-1',
      upToMessageId: 'm2',
    });
  });

  it('leaves a message unread that a refetch brings in behind the open thread', () => {
    const view = render(
      <SparkyChatInterface
        chatId={null}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    mockHistory = {
      data: [message('m1'), message('m2'), message('m3')],
      dataUpdatedAt: Infinity,
    };
    view.rerender(
      <SparkyChatInterface
        chatId={null}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect(mockMarkRead).toHaveBeenCalledTimes(1);
  });

  it('marks nothing when loading failed or in the Sparky chat', () => {
    mockHistory = { data: undefined, dataUpdatedAt: Infinity };
    render(
      <SparkyChatInterface
        chatId={null}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    mockCoachId = null;
    mockHistory = { data: [message('m1')], dataUpdatedAt: Infinity };
    render(
      <SparkyChatInterface
        chatId={null}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect(mockMarkRead).not.toHaveBeenCalled();
  });
});

describe('which chat a message is sent to', () => {
  const send = async () => {
    const { prepareSendMessagesRequest } = jest
      .mocked(AssistantChatTransport)
      .mock.calls.at(-1)![0] as unknown as {
      prepareSendMessagesRequest: (options: object) => Promise<{
        body: { chatId?: string; conversationId: string };
      }>;
    };
    const { body } = await prepareSendMessagesRequest({
      messages: [],
      body: {},
    });
    return { chatId: body.chatId, conversationId: body.conversationId };
  };

  beforeEach(() => {
    startChat.mockReset();
    mockUseHistory.mockClear();
    mockCoachId = null;
    mockHistory = { data: [], dataUpdatedAt: Infinity };
  });

  it('saves a new chat once, with its first message', async () => {
    startChat
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue('new-chat');
    const view = render(
      <SparkyChatInterface
        chatId={undefined}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect(startChat).not.toHaveBeenCalled();

    await expect(send()).rejects.toThrow('offline');
    const sent = {
      chatId: 'new-chat',
      conversationId: 'conversation me:new-chat',
    };
    // Also for two messages at a time.
    expect(await Promise.all([send(), send()])).toEqual([sent, sent]);
    view.rerender(
      <SparkyChatInterface
        chatId="new-chat"
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect(await send()).toEqual(sent);
    expect(startChat).toHaveBeenCalledTimes(2);
    // Loading it now would take the answer being written off the screen.
    expect(mockUseHistory.mock.calls.every(([, , enabled]) => !enabled)).toBe(
      true
    );
  });

  it('starts a new chat empty, whatever the original has cached', () => {
    mockHistory = { data: [message('original')], dataUpdatedAt: Infinity };
    render(
      <SparkyChatInterface
        chatId={undefined}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect(jest.mocked(useChatRuntime).mock.lastCall![0]!.messages).toEqual([]);
  });

  it('answers an approval in the conversation that asked, also from another device', async () => {
    render(
      <SparkyChatInterface
        chatId="chat-1"
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    const { prepareSendMessagesRequest } = jest.mocked(AssistantChatTransport)
      .mock.lastCall![0] as unknown as {
      prepareSendMessagesRequest: (
        options: object
      ) => Promise<{ body: { conversationId: string } }>;
    };
    const { body } = await prepareSendMessagesRequest({
      messages: [
        {
          role: 'assistant',
          metadata: { chat_conversation_id: 'on the phone' },
        },
      ],
      body: {},
    });
    expect(body.conversationId).toBe('on the phone');
  });

  it('names the profile it is for', () => {
    render(
      <SparkyChatInterface
        chatId={null}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect(
      jest.mocked(AssistantChatTransport).mock.lastCall![0]!.headers
    ).toEqual({ 'x-on-behalf-of-user-id': 'me' });
  });

  it('names the chat, but neither the original nor beside a coach', async () => {
    render(
      <SparkyChatInterface
        chatId="chat-1"
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect(await send()).toEqual({
      chatId: 'chat-1',
      conversationId: 'conversation me:chat-1',
    });
    expect(mockUseHistory).toHaveBeenLastCalledWith(
      'me',
      'never',
      true,
      null,
      'chat-1'
    );

    render(
      <SparkyChatInterface
        chatId={null}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect((await send()).chatId).toBeUndefined();

    mockCoachId = 'coach-1';
    render(
      <SparkyChatInterface
        chatId="chat-1"
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    expect(await send()).toEqual({
      chatId: undefined,
      conversationId: 'conversation me:coach-1',
    });
    expect(startChat).not.toHaveBeenCalled();
  });
});

describe('leaving a thread while its answer is written', () => {
  type Transport = {
    resumeStreamIsReplay: boolean;
    resumable: { storage: { getStreamId: () => string | null } };
    fetch: typeof fetch;
    prepareSendMessagesRequest: (
      options: object
    ) => Promise<{ body: { turnId: string } }>;
  };
  const transport = () =>
    jest
      .mocked(AssistantChatTransport)
      .mock.calls.at(-1)![0] as unknown as Transport;
  const finish = (how: { isAbort: boolean }) =>
    (
      jest.mocked(useChatRuntime).mock.calls.at(-1)![0] as unknown as {
        onFinish: (event: typeof how) => void;
      }
    ).onFinish(how);
  const open = () =>
    render(
      <SparkyChatInterface
        chatId={null}
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
  const send = async () =>
    (await transport().prepareSendMessagesRequest({ messages: [], body: {} }))
      .body.turnId;
  const waiting = (turnId: string) => ({
    data: [{ ...message('m1'), isUser: true, metadata: { turnId } }],
    dataUpdatedAt: Infinity,
  });

  beforeEach(() => {
    mockEndTurn.mockClear();
    reload.mockClear();
    mockCoachId = null;
    mockHistory = { data: [], dataUpdatedAt: Infinity };
  });

  it('stops the answer on Stop, but not on leaving', async () => {
    const view = open();
    const first = await send();
    expect(transport().resumable.storage.getStreamId()).toBe(first);
    finish({ isAbort: true });
    expect(mockEndTurn).toHaveBeenLastCalledWith(first, true, false);
    expect(transport().resumable.storage.getStreamId()).toBeNull();

    const second = await send();
    expect(second).not.toBe(first);
    view.unmount();
    finish({ isAbort: true });
    expect(mockEndTurn).toHaveBeenLastCalledWith(second, true, true);
  });

  it.each([
    ['left', false, 1],
    ['stopped, then left', true, 0],
  ])(
    'sends a message being prepared when its chat is %s',
    async (_name, isStopped, times) => {
      const original = globalThis.fetch;
      const fetchMock = jest.fn((_url: string, init?: RequestInit) =>
        init?.signal?.aborted
          ? Promise.reject(init.signal.reason)
          : Promise.resolve({ ok: true })
      );
      globalThis.fetch = fetchMock as never;
      const { prototype } = AssistantChatTransport;
      prototype.sendMessages = jest.fn();
      try {
        const view = open();
        const { fetch: post } = transport() as unknown as {
          fetch: typeof fetch;
        };
        const cut = new AbortController();
        const { signal } = cut;
        const instance = jest
          .mocked(AssistantChatTransport)
          .mock.instances.at(-1)!;
        // The library sends with a copy, made like this.
        const Copied = instance.constructor as new (
          options: object
        ) => typeof instance;
        void new Copied(transport()).sendMessages({
          abortSignal: signal,
        } as never);
        if (isStopped) cut.abort();
        view.unmount();
        cut.abort();
        await expect(post('/stream', { method: 'POST', signal })).rejects.toBe(
          signal.reason
        );
        expect(
          fetchMock.mock.calls.filter(([, init]) => !init?.signal)
        ).toHaveLength(times);
      } finally {
        globalThis.fetch = original;
        Reflect.deleteProperty(prototype, 'sendMessages');
      }
    }
  );

  it('knows that only the rest of an answer is sent after an approval', () => {
    mockHistory = waiting('turn-0');
    open();
    expect(transport().resumeStreamIsReplay).toBe(true);

    mockHistory = {
      data: [{ ...message('m2'), metadata: { pendingTurnId: 'turn-0' } }],
      dataUpdatedAt: Infinity,
    };
    open();
    expect(transport().resumable.storage.getStreamId()).toBe('turn-0');
    expect(transport().resumeStreamIsReplay).toBe(false);
  });

  it('joins the answer it opens on, and loads a finished one once', async () => {
    const original = { fetch: globalThis.fetch, Response: globalThis.Response };
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 410,
      headers: new Map(),
    });
    globalThis.Response = class {} as unknown as typeof Response;
    try {
      mockHistory = waiting('turn-1');
      const view = open();
      const { resumable, fetch: join } = transport();
      expect(resumable.storage.getStreamId()).toBe('turn-1');
      await join('/turn', { method: 'GET' });
      expect(reload).toHaveBeenCalledTimes(1);
      view.unmount();

      open();
      expect(transport().resumable.storage.getStreamId()).toBeNull();
    } finally {
      Object.assign(globalThis, original);
    }
  });
});

it('offers to try again when the messages do not load', () => {
  const refetch = jest.fn();
  mockCoachId = null;
  mockHistory = { data: undefined, dataUpdatedAt: 0, isError: true, refetch };
  jest.mocked(useChatRuntime).mockClear();
  render(
    <SparkyChatInterface
      chatId="chat-1"
      onStartChat={startChat}
      onReload={reload}
      takeDraft={mockTakeDraft}
      keepDraft={mockKeepDraft}
    />
  );
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(useChatRuntime).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button'));
  expect(refetch).toHaveBeenCalledTimes(1);
});

it('takes over what was not sent when it was loaded again', () => {
  mockCoachId = null;
  mockHistory = { data: [], dataUpdatedAt: Infinity };
  const file = { name: 'meal.png' };
  mockTakeDraft.mockReturnValueOnce({ text: 'half', attachments: [{ file }] });
  render(
    <SparkyChatInterface
      chatId="chat-1"
      onStartChat={startChat}
      onReload={reload}
      takeDraft={mockTakeDraft}
      keepDraft={mockKeepDraft}
    />
  );
  expect(mockComposer.setText).toHaveBeenCalledWith('half');
  expect(mockComposer.addAttachment).toHaveBeenCalledWith(file);
});

it('hands over what was not sent as it closes, for the chat it has become', () => {
  mockCoachId = null;
  mockHistory = { data: [], dataUpdatedAt: Infinity };
  const keepFor = { new: jest.fn(), saved: jest.fn() };
  const chat = (chatId: string | undefined, keepDraft: jest.Mock) => (
    <SparkyChatInterface
      chatId={chatId}
      onStartChat={startChat}
      onReload={reload}
      takeDraft={mockTakeDraft}
      keepDraft={keepDraft}
    />
  );
  const { rerender, unmount } = render(chat(undefined, keepFor.new));
  rerender(chat('chat-1', keepFor.saved));
  expect(keepFor.saved).not.toHaveBeenCalled();
  unmount();
  expect(keepFor.new).not.toHaveBeenCalled();
  expect(keepFor.saved.mock.calls).toEqual([
    [{ text: 'half a thought', attachments: [] }],
  ]);
});

it.each([
  ['hands over', true],
  ['says nothing, its chat deleted, about', false],
])('%s a message whose photo is still being read at close', (_, isKept) => {
  mockCoachId = null;
  mockHistory = { data: [], dataUpdatedAt: Infinity };
  const [sent, next] = [{ id: 'sent' }, { id: 'next' }];
  mockToast.mockClear();
  mockKeepDraft.mockReturnValueOnce(isKept);
  const { unmount } = render(
    <SparkyChatInterface
      chatId="chat-1"
      onStartChat={startChat}
      onReload={reload}
      takeDraft={mockTakeDraft}
      keepDraft={mockKeepDraft}
    />
  );
  const state = jest.spyOn(mockComposer, 'getState').mockReturnValue({
    text: 'and this',
    attachments: [next],
    submission: { text: 'How many calories?', attachments: [sent] },
  } as never);
  unmount();
  expect(mockKeepDraft.mock.lastCall![0]).toMatchObject({
    text: 'How many calories?\nand this',
    attachments: [sent, next],
  });
  expect(mockToast.mock.calls).toMatchObject(
    isKept
      ? [
          [
            {
              description:
                'Sparky did not get your last message. Please send it again.',
            },
          ],
        ]
      : []
  );
  state.mockRestore();
});

it.each([
  ['until its answer is saved', 'slow', 2],
  ['three times at most, whatever older answers there are', 'older', 3],
])('can stop an answer it cannot show, and looks %s', async (_, id, looks) => {
  jest.useFakeTimers();
  const original = globalThis.fetch;
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: false,
    status: 503,
    headers: new Map([
      ['Retry-After', '2'],
      ['X-Turn-State', 'pending'],
    ]),
  });
  mockCoachId = null;
  mockEndTurn.mockReset().mockResolvedValue(undefined);
  reload.mockClear();
  const prompt = { ...message('m1'), isUser: true };
  const refetch = jest
    .fn()
    .mockResolvedValueOnce({ data: [prompt] })
    .mockResolvedValue({
      data: [prompt, { ...message('m2'), metadata: { turnId: id } }],
    });
  mockHistory = {
    data: [{ ...prompt, metadata: { turnId: 'slow' } }],
    refetch,
    dataUpdatedAt: Infinity,
  };
  try {
    render(
      <SparkyChatInterface
        chatId="chat-1"
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    const { fetch: join } = jest.mocked(AssistantChatTransport).mock
      .lastCall![0] as unknown as { fetch: typeof fetch };
    const closing = new AbortController();
    const joined = join('/turn', { method: 'GET', signal: closing.signal });
    const ended = expect(joined).rejects.toBeDefined();
    await act(() => jest.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('status')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button')));
    expect(screen.getByRole('button')).toHaveProperty('disabled', true);
    // The turn ends for the join before what was written is saved.
    jest.mocked(globalThis.fetch).mockResolvedValue({
      ok: false,
      status: 410,
      headers: new Map(),
    } as never);
    await act(() => jest.advanceTimersByTimeAsync(looks * 2000 - 1));
    expect(refetch).toHaveBeenCalledTimes(looks - 1);
    expect(reload).not.toHaveBeenCalled();
    await act(() => jest.advanceTimersByTimeAsync(1));
    expect(mockEndTurn).toHaveBeenCalledWith('slow', true, false);
    expect(reload).toHaveBeenCalledTimes(1);
    closing.abort();
    await ended;
  } finally {
    globalThis.fetch = original;
    jest.useRealTimers();
  }
});

it('says that it is checking on a message while the server is out of reach', async () => {
  jest.useFakeTimers();
  const original = globalThis.fetch;
  globalThis.fetch = jest.fn().mockRejectedValue(new TypeError('offline'));
  mockCoachId = null;
  mockHistory = { data: [], dataUpdatedAt: Infinity };
  try {
    render(
      <SparkyChatInterface
        chatId="chat-1"
        onStartChat={startChat}
        onReload={reload}
        takeDraft={mockTakeDraft}
        keepDraft={mockKeepDraft}
      />
    );
    const { fetch: post, resumable } = jest.mocked(AssistantChatTransport).mock
      .lastCall![0] as unknown as {
      fetch: typeof fetch;
      resumable: { storage: { setStreamId: (id: string) => void } };
    };
    resumable.storage.setStreamId('t1');
    const ended = expect(post('/stream', { method: 'POST' })).rejects.toThrow(
      'offline'
    );
    await act(() => jest.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('status')).toBeTruthy();
    await act(() => jest.advanceTimersByTimeAsync(30_000));
    await ended;
    expect(screen.queryByRole('status')).toBeNull();
  } finally {
    globalThis.fetch = original;
    jest.useRealTimers();
  }
});
