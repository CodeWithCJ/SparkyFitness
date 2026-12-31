import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useChatHistoryQuery,
  useDeleteChatMessage,
} from '@/hooks/AI/useSparkyChat';
import {
  deleteChatMessage,
  isChatTurnRunning,
  loadChatHistory,
} from '@/api/Chatbot/sparkyChatService';

jest.mock('@/api/Chatbot/sparkyChatService', () => ({
  loadChatHistory: jest.fn(),
  deleteChatMessage: jest.fn(),
  isChatTurnRunning: jest.fn(),
}));
const load = jest.mocked(loadChatHistory);

const setup = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
};
const useHistory = (chatId: string) =>
  useChatHistoryQuery('me', 'never', true, null, chatId);
const answer = (state: string) => [
  {
    id: 'a1',
    content: '',
    isUser: false,
    timestamp: new Date(0),
    metadata: { pendingTurnId: 't1' },
    parts: [{ type: 'tool-sparky_write', state }],
  },
];

beforeEach(() => {
  jest.useFakeTimers();
  load.mockReset();
});
afterEach(() => jest.useRealTimers());

it('shows an answer only once the approval it goes on from is saved', async () => {
  const saved = answer('approval-responded');
  jest.mocked(isChatTurnRunning).mockResolvedValue(true);
  load
    .mockResolvedValueOnce(answer('approval-requested') as never)
    .mockResolvedValueOnce(saved as never);
  const { result } = renderHook(() => useHistory('c1'), { wrapper: setup() });
  await act(() => jest.advanceTimersByTimeAsync(900));
  expect(load).toHaveBeenCalledTimes(1);
  expect(result.current.data).toBeUndefined();
  await act(() => jest.advanceTimersByTimeAsync(200));
  expect(result.current.data).toEqual(saved);
});

it('shows the question again when its answer failed before it was saved', async () => {
  const open = answer('approval-requested');
  load.mockResolvedValue(open as never);
  jest.mocked(isChatTurnRunning).mockResolvedValue(false);
  const { result } = renderHook(() => useHistory('c1'), { wrapper: setup() });
  await act(() => jest.advanceTimersByTimeAsync(10));
  expect(isChatTurnRunning).toHaveBeenCalledWith('me', 't1');
  expect(result.current.data).toEqual(open);
});

it('deletes a message without ending the first load of another chat', async () => {
  let loaded: (messages: never) => void = () => {};
  load.mockReturnValue(new Promise((resolve) => (loaded = resolve)));
  const { result } = renderHook(
    () => ({ query: useHistory('c1'), remove: useDeleteChatMessage() }),
    { wrapper: setup() }
  );
  await act(() => result.current.remove('m1'));
  expect(deleteChatMessage).toHaveBeenCalledWith('m1');
  await act(async () => {
    loaded(answer('output-available') as never);
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(result.current.query.data).toHaveLength(1);
});
