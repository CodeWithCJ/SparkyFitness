import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock('../db/poolManager.js', () => ({ getClient: mocks.getClient }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import {
  ActivityEditError,
  reapplyActivityEdits,
  trimEntry,
  undoTrim,
} from '../services/activityEditService.js';

const ENTRY = '11111111-1111-4111-8111-111111111111';

describe('trimming for someone else', () => {
  beforeEach(() => vi.clearAllMocks());

  it('refuses a trim from a family delegate before touching the diary', async () => {
    await expect(
      trimEntry('owner', 'delegate', ENTRY, {
        keep_from: '2026-10-12T08:00:00.000Z',
        keep_to: '2026-10-12T08:30:00.000Z',
      })
    ).rejects.toMatchObject({ name: 'ActivityEditError', status: 403 });
    expect(mocks.getClient).not.toHaveBeenCalled();
  });

  it('refuses an undo from a family delegate before touching the diary', async () => {
    const result = undoTrim('owner', 'delegate', ENTRY);
    await expect(result).rejects.toBeInstanceOf(ActivityEditError);
    expect(mocks.getClient).not.toHaveBeenCalled();
  });

  it('leaves a trim alone when a family delegate wrote the activity', async () => {
    await reapplyActivityEdits('owner', 'delegate');
    expect(mocks.getClient).not.toHaveBeenCalled();
  });
});
