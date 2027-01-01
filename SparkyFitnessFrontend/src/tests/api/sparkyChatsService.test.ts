import { apiCall } from '@/api/api';
import {
  createSparkyChat,
  deleteSparkyChat,
  listSparkyChats,
  renameSparkyChat,
} from '@/api/Chatbot/sparkyChatsService';

jest.mock('@/api/api', () => ({ apiCall: jest.fn() }));

it('names the profile on every request, and the original chat by its word', async () => {
  await listSparkyChats('profile');
  await createSparkyChat('profile');
  await renameSparkyChat('profile', null, 'Meals');
  await deleteSparkyChat('profile', null);
  await deleteSparkyChat('profile', 'chat-1');

  const headers = { 'x-on-behalf-of-user-id': 'profile' };
  expect(jest.mocked(apiCall).mock.calls).toEqual([
    ['/v2/chats', { method: 'GET', headers }],
    ['/v2/chats', { method: 'POST', headers, suppressErrorToast: true }],
    [
      '/v2/chats/original',
      { method: 'PATCH', body: { title: 'Meals' }, headers },
    ],
    ['/v2/chats/original', { method: 'DELETE', headers }],
    ['/v2/chats/chat-1', { method: 'DELETE', headers }],
  ]);
});
