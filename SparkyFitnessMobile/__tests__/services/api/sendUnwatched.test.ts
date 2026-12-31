import { fetch as expoFetch } from 'expo/fetch';
import { sendUnwatched } from '../../../src/services/api/chatTransport';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('@assistant-ui/react-ai-sdk', () => ({
  AssistantChatTransport: class {},
}));
const fetchMock = jest.mocked(expoFetch);

const URL = 'https://sparky.test/api/chat/stream';
const headers = { Authorization: 'Bearer me' };
const reply = (status: number, body = '', isPending = false) =>
  ({
    ok: status < 400,
    status,
    headers: new Headers(isPending ? { 'X-Turn-State': 'pending' } : {}),
    json: async () => JSON.parse(body),
  }) as never;
const send = () => sendUnwatched(URL, { method: 'POST', headers }, 't1');

beforeEach(() => {
  jest.useFakeTimers();
  fetchMock.mockReset();
});
afterEach(() => jest.useRealTimers());

it('is content with a message that was taken', async () => {
  fetchMock.mockResolvedValueOnce(reply(200));
  expect(await send()).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('tells at once why the server refused a message', async () => {
  fetchMock.mockResolvedValueOnce(reply(429, '{"error":"Too many."}'));
  expect(await send()).toEqual(new Error('Too many.'));
  fetchMock.mockResolvedValueOnce(reply(500, 'oops'));
  expect(await send()).toEqual(new Error());
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it.each([
  ['is being answered', reply(200)],
  ['is answered', reply(410)],
  ['cannot be followed', reply(503, '', true)],
])(
  'reports nothing after a lost connection when the message %s',
  async (_name, turn) => {
    fetchMock
      .mockRejectedValueOnce(new Error('lost'))
      .mockRejectedValueOnce(new Error('lost'))
      .mockResolvedValueOnce(reply(503, '{"error":"No database."}'))
      .mockResolvedValueOnce(turn);
    const sent = send();
    await jest.advanceTimersByTimeAsync(6000);
    expect(await sent).toBeNull();
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://sparky.test/api/chat/turns/t1/stream',
      { headers }
    );
  }
);

it('reports a lost message once the server says it has none, or never answers', async () => {
  fetchMock
    .mockResolvedValueOnce(reply(504, '<html>'))
    .mockResolvedValueOnce(reply(404));
  const unknown = send();
  await jest.advanceTimersByTimeAsync(2000);
  expect(await unknown).toEqual(new Error());

  fetchMock.mockReset().mockRejectedValue(new Error('offline'));
  const offline = send();
  await jest.advanceTimersByTimeAsync(30_000);
  expect(await offline).toEqual(new Error('offline'));
});
