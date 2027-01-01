import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useChatTurnRecovery } from '../../src/hooks/useChatTurnRecovery';
import {
  loadChatHistory,
  stopChatTurn,
  mapHistoryToInitialMessages,
  type ChatHistoryEntry,
} from '../../src/services/api/chatApi';
import { getActiveServerConfig } from '../../src/services/storage';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('@assistant-ui/react-ai-sdk', () => ({
  AssistantChatTransport: class {
    reconnectToStream = () => mockJoin();
  },
}));
const mockJoin = jest.fn();
jest.mock('../../src/services/storage', () => ({
  ...jest.requireActual('../../src/services/storage'),
  getActiveServerConfig: jest.fn(),
}));
jest.mock('../../src/services/api/chatApi', () => ({
  ...jest.requireActual('../../src/services/api/chatApi'),
  loadChatHistory: jest.fn(),
  stopChatTurn: jest.fn(),
}));

const OWNER = {
  id: 'srv-1',
  url: 'https://sparky.example',
  proxyHeaders: [],
} as any;
const TURN = '11111111-1111-4111-8111-111111111111';

const prompt: ChatHistoryEntry = {
  id: 'u',
  message_type: 'user',
  content: 'How was my week?',
  metadata: { turnId: TURN },
  created_at: '',
};
const answered: ChatHistoryEntry[] = [
  prompt,
  {
    id: 'a',
    message_type: 'assistant',
    content: 'You trained three times.',
    metadata: { turnId: TURN },
    created_at: '',
  },
];

beforeEach(() => mockJoin.mockReset().mockResolvedValue(null));

// The server keeps each coach's thread apart from the main Sparky chat.
it.each([
  ["a coach's thread", 'c1', null],
  ['the original Sparky chat', null, null],
  ['another Sparky chat', null, 'chat-1'],
])('recovers a saved answer from %s', async (_thread, coachId, chatId) => {
  jest.mocked(getActiveServerConfig).mockResolvedValue(OWNER);
  jest
    .mocked(loadChatHistory)
    .mockImplementation(async (_config, _signal, coach, chat) =>
      (coach ?? null) === coachId && (chat ?? null) === chatId ? answered : []
    );
  const seed = mapHistoryToInitialMessages([prompt]);
  const onRecovered = jest.fn();
  const onError = jest.fn();
  const getChatId = () => chatId;

  renderHook(() =>
    useChatTurnRecovery(
      OWNER,
      coachId,
      getChatId,
      seed,
      undefined,
      onRecovered,
      onError
    )
  );

  await waitFor(() =>
    expect(onRecovered).toHaveBeenCalledWith(
      mapHistoryToInitialMessages(answered),
      TURN
    )
  );
  expect(onError).not.toHaveBeenCalled();
});

describe('an answer that is written while its thread was left', () => {
  const setup = () => {
    jest.mocked(getActiveServerConfig).mockResolvedValue(OWNER);
    jest.mocked(loadChatHistory).mockResolvedValue([prompt]);
    const onRecovered = jest.fn();
    const onError = jest.fn();
    const seed = mapHistoryToInitialMessages([prompt]);
    const getChatId = () => 'chat-1';
    const hook = renderHook(() =>
      useChatTurnRecovery(
        OWNER,
        null,
        getChatId,
        seed,
        undefined,
        onRecovered,
        onError
      )
    );
    return { ...hook, onRecovered, onError };
  };
  let end: () => void;
  beforeEach(() => {
    jest.useFakeTimers();
    mockJoin.mockReturnValue(
      new Promise((resolve) => {
        end = () => resolve(null);
      })
    );
    jest.mocked(stopChatTurn).mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => jest.useRealTimers());

  it('is announced until it is there', async () => {
    const { result, onRecovered } = setup();
    await act(() => jest.advanceTimersByTimeAsync(0));
    expect(result.current.unseen).toBe('answering');
    jest.mocked(loadChatHistory).mockResolvedValue(answered);
    await act(async () => end());
    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(result.current.unseen).toBeUndefined();
  });

  it('can be stopped, which shows what was written', async () => {
    const { result, onRecovered, onError } = setup();
    await act(() => jest.advanceTimersByTimeAsync(0));
    jest.mocked(loadChatHistory).mockResolvedValue(answered);
    await act(async () => void result.current.stopUnseen());
    expect(result.current.unseen).toBe('stopping');
    expect(stopChatTurn).toHaveBeenCalledWith(OWNER, TURN);
    expect(onRecovered).not.toHaveBeenCalled();
    await act(() => jest.advanceTimersByTimeAsync(2000));
    expect(onRecovered.mock.calls).toEqual([
      [mapHistoryToInitialMessages(answered), TURN],
    ]);
    expect(result.current.unseen).toBeUndefined();
    expect(onError).not.toHaveBeenCalled();
  });

  it('waits a little for what another server process has written', async () => {
    const { result, onRecovered } = setup();
    await act(() => jest.advanceTimersByTimeAsync(0));
    await act(async () => void result.current.stopUnseen());
    await act(() => jest.advanceTimersByTimeAsync(2000));
    expect(onRecovered).not.toHaveBeenCalled();
    jest.mocked(loadChatHistory).mockResolvedValue(answered);
    await act(() => jest.advanceTimersByTimeAsync(2000));
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it('shows the chat as it is when nothing was written before Stop', async () => {
    const { result, onRecovered } = setup();
    await act(() => jest.advanceTimersByTimeAsync(0));
    await act(async () => void result.current.stopUnseen());
    await act(() => jest.advanceTimersByTimeAsync(6000));
    expect(onRecovered.mock.calls).toEqual([
      [mapHistoryToInitialMessages([prompt]), TURN],
    ]);
    expect(result.current.unseen).toBeUndefined();
  });

  it('shows what was written also after the app was left on Stop', async () => {
    const listen = jest.mocked(AppState.addEventListener);
    const { result, onRecovered } = setup();
    const change = (state: AppStateStatus) =>
      act(async () => listen.mock.calls.at(-1)![1](state));
    await act(() => jest.advanceTimersByTimeAsync(0));
    await act(async () => void result.current.stopUnseen());
    await change('background');
    expect(result.current.unseen).toBeUndefined();
    jest.mocked(loadChatHistory).mockResolvedValue(answered);
    await change('active');
    await act(() => jest.advanceTimersByTimeAsync(0));
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it('says so when it could not be stopped, and offers it again', async () => {
    const { result, onRecovered, onError } = setup();
    await act(() => jest.advanceTimersByTimeAsync(0));
    jest.mocked(stopChatTurn).mockRejectedValue(new Error('offline'));
    await act(async () => void result.current.stopUnseen());
    await act(() => jest.advanceTimersByTimeAsync(2000));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onRecovered).not.toHaveBeenCalled();
    expect(result.current.unseen).toBe('answering');

    jest.mocked(stopChatTurn).mockResolvedValue(undefined);
    jest.mocked(loadChatHistory).mockResolvedValue(answered);
    await act(async () => void result.current.stopUnseen());
    await act(() => jest.advanceTimersByTimeAsync(2000));
    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(result.current.unseen).toBeUndefined();
  });

  it('still delivers a failed Stop after another message was sent', async () => {
    const listen = jest.mocked(AppState.addEventListener);
    const { result } = setup();
    const change = (state: AppStateStatus) =>
      act(async () => listen.mock.calls.at(-1)![1](state));
    await act(() => jest.advanceTimersByTimeAsync(0));
    jest.mocked(stopChatTurn).mockRejectedValue(new Error('offline'));
    await act(async () => void result.current.stopUnseen());
    await act(() => jest.advanceTimersByTimeAsync(2000));
    act(() => void result.current.begin(true));
    jest.mocked(stopChatTurn).mockReset().mockResolvedValue(undefined);
    await change('background');
    await change('active');
    expect(stopChatTurn).toHaveBeenCalledWith(OWNER, TURN);
  });

  it('shows what was written also when the chat was left on Stop', async () => {
    const first = setup();
    await act(() => jest.advanceTimersByTimeAsync(0));
    let fail = (_error: Error) => {};
    jest.mocked(stopChatTurn).mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      })
    );
    await act(async () => void first.result.current.stopUnseen());
    first.unmount();
    await act(async () => fail(new Error('offline')));

    jest.mocked(stopChatTurn).mockReset().mockResolvedValue(undefined);
    const { result, onRecovered } = setup();
    await act(() => jest.advanceTimersByTimeAsync(0));
    expect(result.current.unseen).toBe('stopping');
    jest.mocked(loadChatHistory).mockResolvedValue(answered);
    await act(() => jest.advanceTimersByTimeAsync(2000));
    expect(stopChatTurn).toHaveBeenCalledWith(OWNER, TURN);
    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(result.current.unseen).toBeUndefined();
  });

  it('loads what was written again when that failed after Stop', async () => {
    const { result, onRecovered } = setup();
    await act(() => jest.advanceTimersByTimeAsync(0));
    await act(async () => void result.current.stopUnseen());
    jest
      .mocked(loadChatHistory)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(answered);
    await act(() => jest.advanceTimersByTimeAsync(2000));
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it('is no longer announced once the answer has ended', async () => {
    mockJoin.mockReset().mockResolvedValue(null);
    const { result } = setup();
    jest
      .mocked(loadChatHistory)
      .mockResolvedValueOnce([prompt])
      .mockReturnValue(new Promise(() => {}));
    await act(() => jest.advanceTimersByTimeAsync(0));
    expect(mockJoin).toHaveBeenCalled();
    expect(result.current.unseen).toBeUndefined();
  });

  it('delivers a Stop again that the app was left with', async () => {
    const listen = jest.mocked(AppState.addEventListener);
    const { result, onRecovered } = setup();
    const change = (state: AppStateStatus) =>
      act(async () => listen.mock.calls.at(-1)![1](state));
    await act(() => jest.advanceTimersByTimeAsync(0));
    jest.mocked(stopChatTurn).mockRejectedValue(new Error('offline'));
    await act(async () => void result.current.stopUnseen());
    await change('background');
    jest.mocked(stopChatTurn).mockReset().mockResolvedValue(undefined);
    jest.mocked(loadChatHistory).mockResolvedValue(answered);
    await change('active');
    await act(() => jest.advanceTimersByTimeAsync(2000));
    expect(stopChatTurn).toHaveBeenCalled();
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it('is no longer announced once another message is sent', async () => {
    const { result } = setup();
    await act(() => jest.advanceTimersByTimeAsync(0));
    act(() => void result.current.begin(true));
    expect(result.current.unseen).toBeUndefined();
  });
});
