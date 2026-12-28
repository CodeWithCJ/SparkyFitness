import { describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import externalProviderRepository from '../models/externalProviderRepository.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

describe('getSyncConnections', () => {
  it("reads the user's own active rows and no credential column", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const release = vi.fn();
    vi.mocked(getClient).mockResolvedValue({ query, release } as never);

    await externalProviderRepository.getSyncConnections('user-1', ['garmin']);

    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('user_id = $1 AND is_active = TRUE');
    expect(sql).not.toMatch(
      /\*|encrypted|token|external_user_id|base_url|app_id|app_key|provider_name|dump/
    );
    expect(params).toEqual(['user-1', ['garmin']]);
    expect(getClient).toHaveBeenCalledWith('user-1');
    expect(release).toHaveBeenCalled();
  });
});
