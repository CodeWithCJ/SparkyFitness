import { createJournalEntry } from '../../src/services/api/journalApi';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(async () => null),
  getActiveServerConfigId: jest.fn(async () => null),
  proxyHeadersToRecord: jest.fn(() => ({})),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

it('posts nothing when there is no server to pin the request to', async () => {
  const fetchSpy = jest.fn();
  global.fetch = fetchSpy;

  await expect(
    createJournalEntry({
      entry_date: '2026-12-23',
      category: 'reflection',
      tags: [],
      is_draft: false,
      photos: [],
      client_id: 'c1',
    } as unknown as Parameters<typeof createJournalEntry>[0])
  ).rejects.toThrow('Server configuration not found.');
  expect(fetchSpy).not.toHaveBeenCalled();
});
