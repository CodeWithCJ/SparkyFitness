import { fetchActivityMap } from '../../src/services/api/activityMapApi';
import { apiFetch } from '../../src/services/api/apiClient';

jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));

const mockFetch = apiFetch as jest.Mock;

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
});
