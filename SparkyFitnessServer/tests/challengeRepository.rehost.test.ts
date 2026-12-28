import { beforeEach, describe, expect, it, vi } from 'vitest';

const { query, release } = vi.hoisted(() => ({
  query: vi.fn(),
  release: vi.fn(),
}));

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(async () => ({ query, release })),
}));

import challengeRepository from '../models/challengeRepository.js';

type Row = Record<string, unknown>;
function script(responses: (sql: string) => { rows: Row[] }) {
  query.mockImplementation(async (sql: string) => responses(sql));
}

const ownerUpdates = () =>
  query.mock.calls
    .map((c) => String(c[0]))
    .filter((sql) => sql.includes('UPDATE challenges SET owner_user_id'));

describe('challenge invite after the host changes', () => {
  beforeEach(() => {
    query.mockReset();
    release.mockReset();
  });

  it('clears the invite when a leaving host passes hosting on', async () => {
    script((sql) => {
      if (sql.startsWith('DELETE FROM challenge_members'))
        return { rows: [{ role: 'host' }] };
      if (sql.includes('SELECT user_id FROM challenge_members'))
        return { rows: [{ user_id: 'heir' }] };
      return { rows: [] };
    });
    await expect(challengeRepository.removeMember('c1', 'host1')).resolves.toBe(
      'host_passed'
    );
    const updates = ownerUpdates();
    expect(updates).toHaveLength(1);
    expect(updates[0]).toContain('invite_code_hash = NULL');
    expect(updates[0]).toContain('invite_expires_at = NULL');
  });

  it('keeps the invite when an ordinary member leaves', async () => {
    script((sql) => {
      if (sql.startsWith('DELETE FROM challenge_members'))
        return { rows: [{ role: 'member' }] };
      if (sql.includes('SELECT user_id FROM challenge_members'))
        return { rows: [{ user_id: 'heir' }] };
      return { rows: [] };
    });
    await expect(challengeRepository.removeMember('c1', 'm1')).resolves.toBe(
      'left'
    );
    expect(ownerUpdates()).toHaveLength(0);
  });

  it('clears the invite when an orphaned challenge gets a new host', async () => {
    script((sql) => {
      if (sql.includes('owner_user_id IS NULL'))
        return { rows: [{ id: 'c1' }] };
      if (sql.includes('SELECT user_id FROM challenge_members'))
        return { rows: [{ user_id: 'heir' }] };
      return { rows: [] };
    });
    await expect(challengeRepository.rehostOrphans()).resolves.toBe(1);
    const updates = ownerUpdates();
    expect(updates).toHaveLength(1);
    expect(updates[0]).toContain('invite_code_hash = NULL');
  });
});
