import {
  createSparkyChat,
  deleteSparkyChat,
  fetchSparkyChats,
  renameSparkyChat,
} from '../../../src/services/api/sparkyChatsApi';
import { apiFetch } from '../../../src/services/api/apiClient';
import { ApiError } from '../../../src/services/api/errors';

jest.mock('../../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
}));
const mockFetch = jest.mocked(apiFetch);

beforeEach(() => mockFetch.mockReset().mockResolvedValue(undefined));

it('lists the chats', async () => {
  const chats = [
    { id: null, title: 'First', last_message_at: '2026-12-30T10:00:00.000Z' },
  ];
  mockFetch.mockResolvedValue({ chats });
  expect(await fetchSparkyChats()).toEqual(chats);
});

it('tells a server without a list from one that fails', async () => {
  mockFetch.mockRejectedValueOnce(new ApiError('none', 404));
  expect(await fetchSparkyChats()).toBeNull();
  mockFetch.mockRejectedValueOnce(new ApiError('down', 503));
  await expect(fetchSparkyChats()).rejects.toThrow('down');
});

it.each([
  ['the original chat', null, '/api/v2/chats/original'],
  ['another chat', 'chat-1', '/api/v2/chats/chat-1'],
])('renames and deletes %s', async (_name, id, endpoint) => {
  await renameSparkyChat(id, 'Race week');
  expect(mockFetch).toHaveBeenLastCalledWith(
    expect.objectContaining({
      endpoint,
      method: 'PATCH',
      body: { title: 'Race week' },
    })
  );
  await deleteSparkyChat(id);
  expect(mockFetch).toHaveBeenLastCalledWith(
    expect.objectContaining({ endpoint, method: 'DELETE' })
  );
});

it('creates a chat', async () => {
  mockFetch.mockResolvedValue({ id: 'chat-2' });
  expect(await createSparkyChat()).toEqual({ id: 'chat-2' });
});
