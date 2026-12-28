import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  isDemoMode,
  getDemoEmail,
  isDemoEmail,
  demoGuard,
  demoRestrictionGuard,
} from '../middleware/demoGuardMiddleware.js';
import {
  getDemoCredentials,
  seedDemoUser,
  resetDemoUserData,
  purgeDemoUserIfExists,
  seedSampleDataForUser,
  removeSampleDataForUser,
} from '../services/demoSeedService.js';
import fs from 'fs';
import path from 'path';
import { UPLOADS_BASE_DIR } from '../utils/uploadsPath.js';
import userRepository from '../models/userRepository.js';
import * as poolManager from '../db/poolManager.js';
import {
  demoAiServiceId,
  insertLifestyleSeedData,
} from '../services/demoSeed/lifestyleSeedData.js';
import type { Request, Response, NextFunction } from 'express';
import type { PoolClient } from 'pg';

vi.mock('../models/userRepository.js', () => ({
  default: {
    findUserByEmail: vi.fn(),
    createUser: vi.fn(),
    deleteUser: vi.fn(),
  },
}));

vi.mock('../db/poolManager.js', () => ({
  getSystemClient: vi.fn(),
  getClient: vi.fn(),
}));

vi.mock('../services/nutrientDisplayPreferenceService.js', () => ({
  createDefaultNutrientPreferencesForUser: vi.fn(),
}));

describe('Demo Mode Infrastructure', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('demoGuardMiddleware', () => {
    it('returns false for isDemoMode when env is unset or false', () => {
      delete process.env.SPARKY_FITNESS_DEMO_MODE;
      expect(isDemoMode()).toBe(false);

      process.env.SPARKY_FITNESS_DEMO_MODE = 'false';
      expect(isDemoMode()).toBe(false);
    });

    it('returns true for isDemoMode when env is "true"', () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
      expect(isDemoMode()).toBe(true);
    });

    it('returns configured or default demo email', () => {
      expect(getDemoEmail()).toBe('demo@sparkyfitness.com');
      process.env.SPARKY_FITNESS_DEMO_EMAIL = 'custom@sparkyfitness.com';
      expect(getDemoEmail()).toBe('custom@sparkyfitness.com');
    });

    it('identifies demo email correctly and case-insensitively', () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
      expect(isDemoEmail('demo@sparkyfitness.com')).toBe(true);
      expect(isDemoEmail('DEMO@SPARKYFITNESS.COM')).toBe(true);
      expect(isDemoEmail(' other@sparkyfitness.com ')).toBe(false);
      expect(isDemoEmail(null)).toBe(false);
    });

    it('bypasses demoGuard when demo mode is inactive', () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'false';
      const req = {
        user: { email: 'demo@sparkyfitness.com' },
      } as unknown as Request;
      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(),
      } as unknown as Response;
      const next = vi.fn() as NextFunction;

      demoGuard(req, res, next);
      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });

    it('blocks demo user mutations with 403 when demo mode is active', () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
      const req = {
        user: { email: 'demo@sparkyfitness.com' },
        method: 'POST',
        originalUrl: '/api/identity/update-email',
      } as unknown as Request;
      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(),
      } as unknown as Response;
      const next = vi.fn() as NextFunction;

      demoGuard(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'DEMO_ACTION_RESTRICTED',
        })
      );
    });

    it('blocks demo user accessing /api/v2/coaches with 403 when demo mode is active', () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
      const req = {
        user: { email: 'demo@sparkyfitness.com' },
        method: 'GET',
        originalUrl: '/api/v2/coaches',
      } as unknown as Request;
      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(),
      } as unknown as Response;
      const next = vi.fn() as NextFunction;

      demoGuard(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'DEMO_ACTION_RESTRICTED',
        })
      );
    });
  });

  describe('demoSeedService', () => {
    it('returns default demo credentials with secure random fallback password', () => {
      delete process.env.SPARKY_FITNESS_DEMO_PASSWORD;
      const creds = getDemoCredentials();
      expect(creds.email).toBe('demo@sparkyfitness.com');
      expect(creds.fullName).toBe('Demo User');
      expect(typeof creds.password).toBe('string');
      expect(creds.password.length).toBeGreaterThanOrEqual(16);
    });

    it('respects custom SPARKY_FITNESS_DEMO_PASSWORD when configured', () => {
      process.env.SPARKY_FITNESS_DEMO_PASSWORD = 'override_from_env_test';
      const creds = getDemoCredentials();
      expect(creds.password).toBe('override_from_env_test');
      delete process.env.SPARKY_FITNESS_DEMO_PASSWORD;
    });

    it('seeds demo user and populates sample entries', async () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce(null);
      vi.mocked(userRepository.createUser).mockResolvedValueOnce(
        'mock-demo-id'
      );

      const mockClient = {
        getTransactionStatus: () => 'T',
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes('SELECT id, name FROM meal_types')) {
            return {
              rows: [
                { id: 'meal-1', name: 'Breakfast' },
                { id: 'meal-2', name: 'Lunch' },
                { id: 'meal-3', name: 'Dinner' },
                { id: 'meal-4', name: 'Snack' },
              ],
            };
          }
          if (sql.includes('RETURNING id')) {
            return {
              rows: [{ id: 'mock-sample-id' }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.mocked(poolManager.getSystemClient).mockResolvedValue(
        mockClient as any
      );

      const userId = await seedDemoUser();
      expect(userId).toBeDefined();
      expect(userRepository.createUser).toHaveBeenCalled();
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE profiles'),
        expect.any(Array)
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO food_entries'),
        expect.any(Array)
      );
      expect(mockClient.release).toHaveBeenCalled();
    });

    it('purges demo user when demo mode is disabled', async () => {
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce({
        id: 'mock-demo-id',
        email: 'demo@sparkyfitness.com',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
      const mockClient = {
        getTransactionStatus: () => 'T',
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes('SELECT bio FROM profiles')) {
            return {
              rows: [
                {
                  bio: 'SparkyFitness Demo Account — Daily sandbox resetting at 00:00 UTC',
                },
              ],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
        mockClient as any
      );
      await purgeDemoUserIfExists();
      expect(userRepository.findUserByEmail).toHaveBeenCalledWith(
        'demo@sparkyfitness.com'
      );
      const sql = mockClient.query.mock.calls.map(([text]) => text);
      expect(sql.slice(0, 2)).toEqual([
        'BEGIN',
        "SELECT pg_advisory_xact_lock(hashtext('sparkyfitness:demo'))",
      ]);
      // Deleted on the locked connection, inside the same transaction.
      expect(mockClient.query).toHaveBeenCalledWith(
        'DELETE FROM "user" WHERE id = $1',
        ['mock-demo-id']
      );
      expect(sql.at(-1)).toBe('COMMIT');
      expect(userRepository.deleteUser).not.toHaveBeenCalled();
      expect(mockClient.release).toHaveBeenCalled();
    });

    it('takes the demo lock before looking the account up when seeding', async () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
      const order: string[] = [];
      vi.mocked(userRepository.findUserByEmail).mockImplementationOnce(
        async () => {
          order.push('findUserByEmail');
          return null;
        }
      );
      vi.mocked(userRepository.createUser).mockResolvedValueOnce(
        'mock-demo-id'
      );
      const mockClient = {
        getTransactionStatus: () => 'T',
        query: vi.fn().mockImplementation(async (sql: string) => {
          order.push(sql);
          if (sql.includes('RETURNING id')) {
            return { rows: [{ id: 'mock-sample-id' }] };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      };
      vi.mocked(poolManager.getSystemClient).mockResolvedValue(
        mockClient as never
      );

      await seedDemoUser();

      expect(order.slice(0, 4)).toEqual([
        'BEGIN',
        "SELECT pg_advisory_xact_lock(hashtext('sparkyfitness:demo'))",
        'findUserByEmail',
        'SELECT pg_advisory_xact_lock(hashtext($1))',
      ]);
      expect(order.at(-1)).toBe('COMMIT');
    });

    it('resets demo user data strictly scoped by user_id', async () => {
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce({
        id: 'mock-demo-id',
        email: 'demo@sparkyfitness.com',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);

      const mockClient = {
        getTransactionStatus: () => 'T',
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes('SELECT bio FROM profiles')) {
            return {
              rows: [
                {
                  bio: 'SparkyFitness Demo Account — Daily sandbox resetting at 00:00 UTC',
                },
              ],
            };
          }
          if (sql.includes('SELECT id, name FROM meal_types')) {
            return {
              rows: [
                { id: 'meal-1', name: 'Breakfast' },
                { id: 'meal-2', name: 'Lunch' },
              ],
            };
          }
          if (sql.includes('RETURNING id')) {
            return {
              rows: [{ id: 'mock-sample-id' }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.mocked(poolManager.getSystemClient).mockResolvedValue(
        mockClient as any
      );

      await resetDemoUserData();
      const sql = mockClient.query.mock.calls.map(([text]) => text);
      // Both locks come before the marker read: the global demo lock, then the
      // per-account sample lock a sample reset or removal also takes.
      expect(sql.slice(0, 2)).toEqual([
        'BEGIN',
        "SELECT pg_advisory_xact_lock(hashtext('sparkyfitness:demo'))",
      ]);
      expect(sql[2]).toBe('SELECT pg_advisory_xact_lock(hashtext($1))');
      expect(sql[3]).toBe('SELECT bio FROM profiles WHERE id = $1');
      expect(mockClient.query).toHaveBeenCalledWith(
        'DELETE FROM food_entries WHERE user_id = $1',
        ['mock-demo-id']
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        'DELETE FROM exercise_entries WHERE user_id = $1',
        ['mock-demo-id']
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        'DELETE FROM check_in_measurements WHERE user_id = $1',
        ['mock-demo-id']
      );
      expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
    });

    it('refuses a reset before cleanup when a family fixture address is taken', async () => {
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce({
        id: 'mock-demo-id',
        email: 'demo@sparkyfitness.com',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
      const mockClient = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes('SELECT bio FROM profiles')) {
            return {
              rows: [
                {
                  bio: 'SparkyFitness Demo Account — Daily sandbox resetting at 00:00 UTC',
                },
              ],
            };
          }
          if (sql.includes('LOWER(email) = ANY')) {
            return { rows: [{ email: 'demo.family.sarah@demo.invalid' }] };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      };
      vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
        mockClient as unknown as PoolClient
      );

      await expect(resetDemoUserData()).rejects.toThrow(
        /fixture address already in use/
      );
      const sql = mockClient.query.mock.calls.map(([text]) => text);
      expect(sql).toContain('ROLLBACK');
      expect(
        sql.some((text) => text.includes('DELETE FROM food_entries'))
      ).toBe(false);
      expect(mockClient.release).toHaveBeenCalled();
    });

    it('safely constrains exercise image cleanup to exercise_entries directory', async () => {
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce({
        id: 'mock-demo-id',
        email: 'demo@sparkyfitness.com',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);

      const mockClient = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes('SELECT bio FROM profiles')) {
            return {
              rows: [
                {
                  bio: 'SparkyFitness Demo Account — Daily sandbox resetting at 00:00 UTC',
                },
              ],
            };
          }
          if (sql.includes('SELECT image_url FROM exercise_entries')) {
            return {
              rows: [
                { image_url: '/uploads/exercise_entries/../../etc/passwd' },
                { image_url: '/uploads/exercise_entries/safe-image.png' },
              ],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
        mockClient as any
      );
      vi.mocked(userRepository.deleteUser).mockResolvedValueOnce(true);

      await purgeDemoUserIfExists();
      expect(mockClient.release).toHaveBeenCalled();
    });
  });

  it('seeds 120 days by default and returns the food entry count', async () => {
    const mockClient = {
      getTransactionStatus: () => 'T',
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT count(*)::int AS count')) {
          return { rows: [{ count: 543 }] };
        }
        if (sql.includes('SELECT id, name FROM meal_types')) {
          return {
            rows: [
              { id: 'meal-1', name: 'Breakfast' },
              { id: 'meal-2', name: 'Lunch' },
              { id: 'meal-3', name: 'Dinner' },
              { id: 'meal-4', name: 'Snack' },
            ],
          };
        }
        if (sql.includes('RETURNING id')) {
          return { rows: [{ id: 1 }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
      mockClient as unknown as PoolClient
    );

    const result = await seedSampleDataForUser('mock-user-id');

    expect(result).toEqual({ days: 120, foodEntries: 543 });
    const sql = mockClient.query.mock.calls.map(([text]) => text);
    expect(sql[0]).toBe('BEGIN');
    expect(sql.at(-1)).toBe('COMMIT');
    expect(
      sql.some((text) => text.includes('INSERT INTO journal_entries'))
    ).toBe(true);
    expect(
      sql.some((text) => text.includes('INSERT INTO sparky_chat_history'))
    ).toBe(true);
    expect(
      sql.some((text) => text.includes('INSERT INTO injection_entries'))
    ).toBe(true);
    expect(
      sql.some(
        (text) =>
          text.includes('INSERT INTO ai_service_settings') ||
          (text.includes('UPDATE user_preferences') &&
            text.includes('active_ai_service_id'))
      )
    ).toBe(false);
    expect(mockClient.release).toHaveBeenCalled();
  });

  it('writes the demo AI provider with a stable ID only when asked', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const client = {
      query: vi
        .fn()
        .mockImplementation(async (sql: string, params: unknown[] = []) => {
          queries.push({ sql, params });
          return { rows: [] };
        }),
    };

    await insertLifestyleSeedData(
      client as unknown as PoolClient,
      'mock-user-id',
      '2026-12-21'
    );
    expect(queries.some((q) => q.sql.includes('ai_service_settings'))).toBe(
      false
    );

    queries.length = 0;
    await insertLifestyleSeedData(
      client as unknown as PoolClient,
      'mock-user-id',
      '2026-12-21',
      true
    );
    const ai = queries.find((q) =>
      q.sql.includes('INSERT INTO ai_service_settings')
    );
    expect(ai).toBeDefined();
    expect(ai!.params[0]).toBe(demoAiServiceId('mock-user-id'));
    expect(ai!.sql).toContain('is_public = true');
    expect(ai!.sql).toContain('up.active_ai_service_id');
    expect(
      queries.some(
        (q) =>
          q.sql.includes('UPDATE user_preferences') &&
          q.sql.includes('active_ai_service_id')
      )
    ).toBe(false);
    expect(demoAiServiceId('mock-user-id')).toBe(ai!.params[0]);
    expect(demoAiServiceId('other-user')).not.toBe(ai!.params[0]);
  });

  it('removes the newer sample records during cleanup', async () => {
    vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce({
      id: 'mock-demo-id',
      email: 'demo@sparkyfitness.com',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    const mockClient = {
      getTransactionStatus: () => 'T',
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT bio FROM profiles')) {
          return {
            rows: [
              {
                bio: 'SparkyFitness Demo Account — Daily sandbox resetting at 00:00 UTC',
              },
            ],
          };
        }
        if (sql.includes('RETURNING id')) {
          return { rows: [{ id: 'mock-sample-id' }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
      mockClient as unknown as PoolClient
    );

    await resetDemoUserData();

    const sql = mockClient.query.mock.calls.map(([text]) => text);
    for (const table of [
      'journal_entries',
      'sparky_chat_history',
      'injection_entries',
    ]) {
      expect(sql).toContain(`DELETE FROM ${table} WHERE user_id = $1`);
    }
    expect(
      sql.some(
        (text) =>
          text.includes('UPDATE onboarding_data') &&
          text.includes('target_weight')
      )
    ).toBe(true);
    expect(
      sql.some(
        (text) =>
          text.includes('UPDATE user_preferences') &&
          text.includes("goal_mode = 'maintain'")
      )
    ).toBe(true);
    expect(
      mockClient.query.mock.calls.some(
        ([text, params]) =>
          typeof text === 'string' &&
          text.includes(
            'DELETE FROM ai_service_settings WHERE id = $1 AND user_id = $2'
          ) &&
          Array.isArray(params) &&
          params[0] === demoAiServiceId('mock-demo-id') &&
          params[1] === 'mock-demo-id'
      )
    ).toBe(true);
    expect(
      sql.some((text) =>
        text.includes(
          'DELETE FROM journal_entry_photos WHERE user_id = $1 RETURNING file_path'
        )
      )
    ).toBe(true);
    expect(sql.some((text) => text.includes('DELETE FROM verification'))).toBe(
      true
    );
    expect(
      sql.some((text) =>
        text.includes('DELETE FROM challenges WHERE id = ANY($1::uuid[])')
      )
    ).toBe(true);
    expect(
      sql.some((text) =>
        text.includes(
          'DELETE FROM family_access WHERE id = ANY($1::uuid[]) OR family_user_id = ANY($2::uuid[])'
        )
      )
    ).toBe(true);
    expect(
      mockClient.query.mock.calls.some(
        ([text, params]) =>
          typeof text === 'string' &&
          text.includes('DELETE FROM "user"') &&
          text.includes('p.bio = $2') &&
          Array.isArray(params) &&
          params[1] === 'SparkyFitness Demo Family Member'
      )
    ).toBe(true);
  });

  it('clamps the requested sample-data days to the supported range', async () => {
    const mockClient = {
      getTransactionStatus: () => 'T',
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT count(*)::int AS count')) {
          return { rows: [{ count: 0 }] };
        }
        if (sql.includes('RETURNING id')) {
          return { rows: [{ id: 1 }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
      mockClient as unknown as PoolClient
    );

    const result = await seedSampleDataForUser('mock-user-id', 999);

    expect(result.days).toBe(365);
  });

  describe('demo marker safety (fails closed)', () => {
    // A normally-created profile is inserted without a bio, so an absent marker
    // is the default state of every real account — never a licence to wipe one.
    function clientWithBio(bio: string | null) {
      return {
        getTransactionStatus: () => 'T',
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes('SELECT bio FROM profiles')) {
            return { rows: [{ bio }] };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      };
    }

    it.each([
      ['a null bio', null],
      ['an empty bio', ''],
      ['someone else’s bio', 'Just here to track my runs'],
    ])('refuses to purge an account with %s', async (_label, bio) => {
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce({
        id: 'real-user-id',
        email: 'demo@sparkyfitness.com',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
      const mockClient = clientWithBio(bio);
      vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        mockClient as any
      );

      await purgeDemoUserIfExists();

      expect(userRepository.deleteUser).not.toHaveBeenCalled();
      expect(mockClient.query).not.toHaveBeenCalledWith(
        expect.stringContaining('DELETE FROM'),
        expect.anything()
      );
      expect(mockClient.release).toHaveBeenCalled();
    });

    it('creates the demo account with the plain user role', async () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce(null);
      vi.mocked(userRepository.createUser).mockResolvedValueOnce('demo-id');
      vi.mocked(poolManager.getSystemClient).mockResolvedValue({
        getTransactionStatus: () => 'T',
        query: vi
          .fn()
          .mockImplementation(async (sql: string) =>
            sql.includes('RETURNING id')
              ? { rows: [{ id: 'sample-id' }] }
              : { rows: [] }
          ),
        release: vi.fn(),
      } as never);

      await seedDemoUser();

      expect(userRepository.createUser).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        expect.any(String),
        expect.any(String),
        'user'
      );
    });

    it('puts a marked demo account that was promoted back to the user role', async () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce({
        id: 'demo-id',
        email: 'demo@sparkyfitness.com',
      } as never);
      const mockClient = clientWithBio(
        'SparkyFitness Demo Account — Daily sandbox resetting at 00:00 UTC'
      );
      vi.mocked(poolManager.getSystemClient).mockResolvedValue(
        mockClient as never
      );

      await seedDemoUser();

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE "user" SET role = \'user\''),
        ['demo-id']
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('is_demo_account = true'),
        ['demo-id']
      );
    });

    it('leaves the role of an account with no marker alone', async () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce({
        id: 'real-user-id',
        email: 'demo@sparkyfitness.com',
      } as never);
      const mockClient = clientWithBio(null);
      vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
        mockClient as never
      );

      await expect(seedDemoUser()).rejects.toThrow(/not marked as a demo/i);
      expect(mockClient.query).not.toHaveBeenCalledWith(
        expect.stringContaining('UPDATE "user" SET role'),
        expect.anything()
      );
    });

    it('refuses to seed over an existing account with no marker', async () => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce({
        id: 'real-user-id',
        email: 'demo@sparkyfitness.com',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
      const mockClient = clientWithBio(null);
      vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        mockClient as any
      );

      await expect(seedDemoUser()).rejects.toThrow(/not marked as a demo/i);
      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockClient.query).not.toHaveBeenCalledWith(
        expect.stringContaining('UPDATE "account" SET password'),
        expect.anything()
      );
    });

    it('skips the daily reset when the marker is absent', async () => {
      vi.mocked(userRepository.findUserByEmail).mockResolvedValueOnce({
        id: 'real-user-id',
        email: 'demo@sparkyfitness.com',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
      const mockClient = clientWithBio(null);
      vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        mockClient as any
      );

      await resetDemoUserData();

      expect(mockClient.query).not.toHaveBeenCalledWith(
        expect.stringContaining('DELETE FROM'),
        expect.anything()
      );
      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
      expect(mockClient.release).toHaveBeenCalled();
    });
  });

  describe('demoRestrictionGuard', () => {
    function run(
      path: string,
      method = 'GET',
      headers: Record<string, string> = {},
      baseUrl = ''
    ) {
      const req = {
        path,
        baseUrl,
        method,
        originalUrl: baseUrl + path,
        headers,
        user: { email: 'demo@sparkyfitness.com' },
      } as unknown as Request;
      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(),
      } as unknown as Response;
      const next = vi.fn() as NextFunction;
      demoRestrictionGuard(req, res, next);
      return { res, next };
    }

    beforeEach(() => {
      process.env.SPARKY_FITNESS_DEMO_MODE = 'true';
    });

    it.each([
      '/api/chat',
      '/api/chat/stream',
      '/api/ai/convert',
      '/mcp',
      '/api/admin/global-settings',
      '/api/integrations/strava/connect',
      '/api/withings/link',
    ])('blocks %s on any method', (path) => {
      const { res, next } = run(path);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
    });

    // /mcp is mounted with app.use('/mcp', ...), so Express strips the mount
    // point and the guard sees '/tools'. Rebuilding the full path is what makes
    // the block work there; asserting on a bare path would pass regardless.
    it('blocks /mcp when mounted, where req.path is relative', () => {
      const { res, next } = run('/tools', 'POST', {}, '/mcp');
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);

      const root = run('/', 'POST', {}, '/mcp');
      expect(root.next).not.toHaveBeenCalled();
      expect(root.res.status).toHaveBeenCalledWith(403);
    });

    // The sandbox has to be usable, not merely non-destructive: the free food
    // and exercise databases need no key and cost the operator nothing, so a
    // visitor must be able to read the provider list in order to search at all.
    // Creating or editing a provider is where an operator-supplied base URL
    // enters, and that stays blocked.
    it('blocks mutations under /api/external-providers but allows reads', () => {
      const read = run('/api/external-providers', 'GET');
      expect(read.next).toHaveBeenCalled();
      expect(read.res.status).not.toHaveBeenCalled();

      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const write = run('/api/external-providers', method);
        expect(write.next).not.toHaveBeenCalled();
        expect(write.res.status).toHaveBeenCalledWith(403);
      }
    });

    it('blocks challenge mutations but allows reads', () => {
      const read = run('/api/v2/challenges', 'GET');
      expect(read.next).toHaveBeenCalled();
      expect(read.res.status).not.toHaveBeenCalled();

      for (const requestPath of [
        '/api/v2/challenges/abc-123/leave',
        '/api/v2/challenges/abc-123/invite',
        '/api/v2/challenges',
      ]) {
        const write = run(requestPath, 'POST');
        expect(write.next).not.toHaveBeenCalled();
        expect(write.res.status).toHaveBeenCalledWith(403);
      }
    });

    it('blocks mutations under /api/identity but allows reads', () => {
      const write = run('/api/identity/profiles', 'PUT');
      expect(write.next).not.toHaveBeenCalled();
      expect(write.res.status).toHaveBeenCalledWith(403);

      const read = run('/api/identity/profiles', 'GET');
      expect(read.next).toHaveBeenCalled();
      expect(read.res.status).not.toHaveBeenCalled();
    });

    // These ingest files as base64 or a pasted document, so the multipart check
    // never sees them.
    it.each([
      '/api/foods/import-from-csv',
      '/api/food-entries/import-from-csv',
      '/api/exercise-entries/import-history-csv',
      '/api/exercise-entries/import-fit',
      '/api/exercises/import-json',
      '/api/foods/scan-label',
      '/api/foods/estimate-food-photo',
      '/api/v2/medications/supplement-label/scan',
      '/api/v2/foods/abc-123/openfoodfacts/contribute',
    ])('blocks non-multipart upload route %s', (path) => {
      const { res, next } = run(path, 'POST');
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
    });

    it('does not block mapping an on-device supplement reading', () => {
      const { res, next } = run(
        '/api/v2/medications/supplement-label/map',
        'POST'
      );
      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });

    it('does not mistake a path merely containing "import" for an import', () => {
      const { res, next } = run('/api/foods/important-notes', 'POST');
      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });

    it('blocks multipart uploads on any route', () => {
      const { res, next } = run('/api/foods/image', 'POST', {
        'content-type': 'multipart/form-data; boundary=x',
      });
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
    });

    it('allows ordinary demo activity through', () => {
      const { res, next } = run('/api/food-entries', 'POST');
      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });

    it('does not touch requests from non-demo users', () => {
      const req = {
        path: '/api/chat',
        method: 'POST',
        originalUrl: '/api/chat',
        headers: {},
        user: { email: 'real-user@example.com' },
      } as unknown as Request;
      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(),
      } as unknown as Response;
      const next = vi.fn() as NextFunction;

      demoRestrictionGuard(req, res, next);
      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  it('removes uploaded files only after cleanup commits', async () => {
    const suffix = `${process.pid}-${Date.now()}`;
    const foodEntryId = `demo-test-food-${suffix}`;
    const foodDir = path.join(UPLOADS_BASE_DIR, 'food_entries', foodEntryId);
    await fs.promises.mkdir(foodDir, { recursive: true });
    const foodPhoto = path.join(foodDir, 'photo.jpg');
    await fs.promises.writeFile(foodPhoto, 'food');

    const exerciseDir = path.join(UPLOADS_BASE_DIR, 'exercise_entries');
    await fs.promises.mkdir(exerciseDir, { recursive: true });
    const exerciseName = `demo-test-${suffix}.jpg`;
    const exerciseFile = path.join(exerciseDir, exerciseName);
    await fs.promises.writeFile(exerciseFile, 'exercise');

    const journalRoot = path.join(UPLOADS_BASE_DIR, 'journal');
    await fs.promises.mkdir(journalRoot, { recursive: true });
    const journalDir = await fs.promises.mkdtemp(
      path.join(journalRoot, 'demo-test-')
    );
    const journalPhoto = path.join(journalDir, 'photo.jpg');
    await fs.promises.writeFile(journalPhoto, 'journal');
    const storedPath = `uploads/journal/${path.basename(journalDir)}/photo.jpg`;

    try {
      const makeClient = (failOnDelete = false) => ({
        getTransactionStatus: () => 'T',
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes('SELECT id FROM food_entries')) {
            return { rows: [{ id: foodEntryId }] };
          }
          if (sql.includes('SELECT image_url FROM exercise_entries')) {
            return {
              rows: [
                { image_url: `/uploads/exercise_entries/${exerciseName}` },
              ],
            };
          }
          if (
            sql.includes('DELETE FROM journal_entry_photos') &&
            sql.includes('RETURNING file_path')
          ) {
            return { rows: [{ file_path: storedPath }] };
          }
          if (failOnDelete && sql.includes('DELETE FROM food_entries')) {
            throw new Error('rollback');
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      });

      vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
        makeClient(true) as unknown as PoolClient
      );
      await expect(removeSampleDataForUser('mock-user-id')).rejects.toThrow(
        'rollback'
      );
      expect(fs.existsSync(foodPhoto)).toBe(true);
      expect(fs.existsSync(exerciseFile)).toBe(true);
      expect(fs.existsSync(journalPhoto)).toBe(true);

      vi.mocked(poolManager.getSystemClient).mockResolvedValueOnce(
        makeClient() as unknown as PoolClient
      );
      await removeSampleDataForUser('mock-user-id');
      expect(fs.existsSync(foodPhoto)).toBe(false);
      expect(fs.existsSync(exerciseFile)).toBe(false);
      expect(fs.existsSync(journalPhoto)).toBe(false);
    } finally {
      await fs.promises.rm(foodDir, { recursive: true, force: true });
      await fs.promises.rm(exerciseFile, { force: true });
      await fs.promises.rm(journalDir, { recursive: true, force: true });
      await fs.promises.rmdir(path.dirname(foodDir)).catch(() => {});
      await fs.promises.rmdir(exerciseDir).catch(() => {});
      await fs.promises.rmdir(journalRoot).catch(() => {});
    }
  });
});
