import { fetchActivityMap } from '../../src/services/api/activityMapApi';
import { apiFetch } from '../../src/services/api/apiClient';
import { getActiveServerConfig } from '../../src/services/storage';

jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
}));

const mockFetch = apiFetch as jest.Mock;
const mockServer = getActiveServerConfig as jest.Mock;

describe('fetchActivityMap', () => {
  it('reads every page and keeps the count from the first', async () => {
    mockFetch
      .mockResolvedValueOnce({
        activities: [{ exercise_entry_id: 'a' }],
        next_cursor: '2026-01-01|a+b',
        pending_count: 7,
      })
      .mockResolvedValueOnce({
        activities: [{ exercise_entry_id: 'b' }],
        next_cursor: null,
        pending_count: 0,
      });
    await expect(fetchActivityMap()).resolves.toEqual({
      activities: [{ exercise_entry_id: 'a' }, { exercise_entry_id: 'b' }],
      pendingCount: 7,
    });
    expect(mockFetch.mock.calls.map(([options]) => options.endpoint)).toEqual([
      '/api/v2/activity-map',
      '/api/v2/activity-map?cursor=2026-01-01%7Ca%2Bb',
    ]);
  });

  it('sends every page to the server active at the start', async () => {
    mockFetch.mockClear();
    mockServer.mockClear();
    const first = { id: 'a', url: 'https://a.example' };
    mockServer
      .mockResolvedValueOnce(first)
      .mockResolvedValue({ id: 'b', url: 'https://b.example' });
    const controller = new AbortController();
    mockFetch
      .mockResolvedValueOnce({
        activities: [],
        next_cursor: 'next',
        pending_count: 0,
      })
      .mockResolvedValueOnce({
        activities: [],
        next_cursor: null,
        pending_count: 0,
      });
    await fetchActivityMap(controller.signal);
    expect(mockServer).toHaveBeenCalledTimes(1);
    for (const [options] of mockFetch.mock.calls) {
      expect(options.serverConfig).toBe(first);
      expect(options.signal).toBe(controller.signal);
    }
  });
});
