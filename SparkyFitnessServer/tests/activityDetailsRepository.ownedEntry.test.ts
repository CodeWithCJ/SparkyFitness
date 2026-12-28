import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getActivityDetailsForOwnedEntry } from '../models/activityDetailsRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const USER = 'user-1';
const ENTRY = '00000000-0000-4000-8000-00000000000a';

describe('getActivityDetailsForOwnedEntry', () => {
  const mockQuery = vi.fn();
  const mockClient = { query: mockQuery, release: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    (getClient as ReturnType<typeof vi.fn>).mockResolvedValue(mockClient);
  });

  it('reads only the requested detail type of an entry the user owns', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ detail_data: JSON.stringify(JSON.stringify({ a: 1 })) }],
    });

    const rows = await getActivityDetailsForOwnedEntry(
      USER,
      ENTRY,
      'full_activity_data'
    );

    const [sql, values] = mockQuery.mock.calls[0]!;
    expect(sql).toContain('ee.user_id = $2');
    expect(sql).toContain('eead.detail_type = $3');
    expect(values).toEqual([ENTRY, USER, 'full_activity_data']);
    // Double-stringified JSON is parsed back to an object.
    expect(rows).toEqual([{ detail_data: { a: 1 } }]);
    expect(mockClient.release).toHaveBeenCalled();
  });
});
