import { waitForChatTurn } from '@/api/Chatbot/sparkyChatService';

jest.mock('@/api/api', () => ({ apiCall: jest.fn() }));

it('waits once for each answer, also where it cannot be followed', async () => {
  jest.useFakeTimers();
  const original = globalThis.fetch;
  const fetchMock = jest
    .fn()
    .mockResolvedValueOnce({
      status: 503,
      text: async () => '',
      headers: new Map([['Retry-After', '2']]),
    })
    .mockResolvedValue({ status: 200, text: async () => '' });
  globalThis.fetch = fetchMock;
  try {
    const first = waitForChatTurn('me', 't1');
    expect(waitForChatTurn('me', 't1')).toBe(first);
    await jest.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1000);
    await first;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/chat/turns/t1/stream', {
      headers: { 'x-on-behalf-of-user-id': 'me' },
    });
    await waitForChatTurn('me', 't1');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  } finally {
    globalThis.fetch = original;
    jest.useRealTimers();
  }
});
