import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import { createTestApp, getSession } from './helpers/createTestApp.js';
import syncedDataService from '../services/syncedDataService.js';
import { canActForUser } from '../utils/actForUser.js';

vi.mock('../services/syncedDataService.js', () => ({
  default: {
    getSyncedSources: vi.fn(),
    deleteSyncedSource: vi.fn(),
  },
}));

vi.mock('../models/userRepository.js', () => ({
  default: {
    ensureUserInitialization: vi.fn(),
    findAuthIdentityById: vi.fn(async () => ({ id: 'admin-id' })),
  },
}));

vi.mock('../utils/actForUser.js', () => ({ canActForUser: vi.fn() }));
vi.mock('../services/accountEventService.js', () => ({
  noteAccountAccess: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const app = createTestApp();
const user = { id: 'test-user-id', lastLoginAt: new Date() };

describe('Synced Data Routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({ user });
    vi.mocked(canActForUser).mockResolvedValue(false);
  });

  it.each(['impersonated', 'delegated'])(
    'keeps snapshot source listing and deletion out of %s contexts',
    async (actor) => {
      if (actor === 'impersonated') {
        getSession.mockResolvedValue({
          user,
          session: { impersonatedBy: 'admin-id' },
        });
      } else {
        vi.mocked(canActForUser).mockResolvedValue(true);
      }
      const cookies =
        actor === 'delegated' ? 'sparky_active_user_id=shared-account-id' : '';
      const summary = await request(app)
        .get('/api/synced-data/sources')
        .set('Cookie', cookies);
      const deleted = await request(app)
        .delete('/api/synced-data/sources/healthkit')
        .set('Cookie', cookies);
      expect(summary.statusCode).toBe(403);
      expect(deleted.statusCode).toBe(403);
      expect(syncedDataService.getSyncedSources).not.toHaveBeenCalled();
      expect(syncedDataService.deleteSyncedSource).not.toHaveBeenCalled();
    }
  );

  describe('GET /api/synced-data/sources', () => {
    it('returns the synced source summary for the user', async () => {
      const summary = [
        {
          source: 'healthkit',
          totalCount: 214,
          byTable: { food_entries: 100, exercise_entries: 114 },
          lastWrittenAt: null,
        },
        {
          source: 'garmin',
          totalCount: 30,
          byTable: { exercise_entries: 30 },
          lastWrittenAt: null,
        },
      ];
      vi.mocked(syncedDataService.getSyncedSources).mockResolvedValue(summary);

      const res = await request(app).get('/api/synced-data/sources');

      expect(res.statusCode).toEqual(200);
      expect(res.body).toEqual(summary);
      expect(syncedDataService.getSyncedSources).toHaveBeenCalledWith(
        'test-user-id'
      );
    });

    it('returns 500 on unexpected service error', async () => {
      vi.mocked(syncedDataService.getSyncedSources).mockRejectedValue(
        new Error('DB error')
      );

      const res = await request(app).get('/api/synced-data/sources');

      expect(res.statusCode).toEqual(500);
    });
  });

  describe('DELETE /api/synced-data/sources/:source', () => {
    it('deletes all synced rows for a source and returns per-table counts', async () => {
      vi.mocked(syncedDataService.deleteSyncedSource).mockResolvedValue({
        byTable: { food_entries: 100, exercise_entries: 114 },
        totalDeleted: 214,
      });

      const res = await request(app).delete(
        '/api/synced-data/sources/healthkit'
      );

      expect(res.statusCode).toEqual(200);
      expect(res.body.totalDeleted).toEqual(214);
      expect(res.body.byTable).toEqual({
        food_entries: 100,
        exercise_entries: 114,
      });
      expect(syncedDataService.deleteSyncedSource).toHaveBeenCalledWith(
        'test-user-id',
        'healthkit'
      );
    });

    it.each([
      ['manual', 'lowercase manual'],
      ['Manual', 'capitalized Manual (exercise_entries default)'],
      ['sparky', 'logged via the Sparky AI assistant'],
      ['Workout Preset', 'workout logged from a preset'],
      ['Workout Plan', 'diary entries from a scheduled plan'],
      ['workout preset', 'preset, lowercased'],
    ])(
      "rejects user-created source '%s' (%s) with 400 before calling the service",
      async (source) => {
        const res = await request(app).delete(
          `/api/synced-data/sources/${encodeURIComponent(source)}`
        );

        expect(res.statusCode).toEqual(400);
        expect(res.body).toHaveProperty('error');
        expect(syncedDataService.deleteSyncedSource).not.toHaveBeenCalled();
      }
    );

    it('returns 500 on unexpected service error', async () => {
      vi.mocked(syncedDataService.deleteSyncedSource).mockRejectedValue(
        new Error('DB error')
      );

      const res = await request(app).delete('/api/synced-data/sources/garmin');

      expect(res.statusCode).toEqual(500);
    });
  });
});
