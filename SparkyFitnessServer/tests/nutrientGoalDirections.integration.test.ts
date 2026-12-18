import pg from 'pg';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { getSystemClient, endPool, withFixedActor } from '../db/poolManager.js';
import { initializeDatabase } from '../utils/initializeDatabase.js';
import nutrientGoalPreferenceRepository from '../models/nutrientGoalPreferenceRepository.js';
import nutrientGoalPreferenceService from '../services/nutrientGoalPreferenceService.js';

async function dbReachable(): Promise<boolean> {
  // CI provisions the database for this file: a missing or unsafe setting,
  // or a failed probe, is a failure there, not a reason to skip. Locally only
  // a database named as a test one is used, since this file writes users.
  const required = process.env.REQUIRE_TEST_DB === '1';
  if (process.env.SKIP_RLS_MATRIX === '1' && !required) return false;
  const configured =
    !!process.env.SPARKY_FITNESS_APP_DB_USER &&
    !!process.env.SPARKY_FITNESS_DB_HOST &&
    /(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? '');
  if (!configured) {
    if (required) {
      throw new Error(
        'REQUIRE_TEST_DB=1 needs SPARKY_FITNESS_DB_HOST, SPARKY_FITNESS_APP_DB_USER and a SPARKY_FITNESS_DB_NAME containing "test".'
      );
    }
    return false;
  }
  const probe = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_APP_DB_USER,
    password: process.env.SPARKY_FITNESS_APP_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch (error) {
    if (required) throw error;
    return false;
  } finally {
    try {
      await probe.end();
    } catch {
      // ignore close errors
    }
  }
}

// set_goals' goal_directions writes several directions at once: all of them
// or none, and only where the acting user may write the diary.
const RUN = await dbReachable();

describe.runIf(RUN)('goal directions batch write integration test', () => {
  let admin: pg.PoolClient | null = null;
  const stamp = Date.now();
  let ownerId: string;
  let strangerId: string;
  let readerId: string;
  let writerId: string;

  const rowsFor = async (userId: string) =>
    (
      await admin!.query(
        `SELECT nutrient_key, goal_type, target_min, target_max
           FROM user_nutrient_goal_preferences
          WHERE user_id = $1 ORDER BY nutrient_key`,
        [userId]
      )
    ).rows;

  beforeAll(async () => {
    await initializeDatabase();
    admin = await getSystemClient();
    if (!admin) throw new Error('No system database client');
    const insertUser = async (label: string) =>
      (
        await admin!.query(
          `INSERT INTO "user" (id, email, name, email_verified, created_at, updated_at)
           VALUES (gen_random_uuid(), $1, $2, true, NOW(), NOW())
           RETURNING id`,
          [`goaldir-${label}-${stamp}@example.test`, `Goal dir ${label}`]
        )
      ).rows[0].id as string;
    ownerId = await insertUser('owner');
    strangerId = await insertUser('stranger');
    readerId = await insertUser('reader');
    writerId = await insertUser('writer');
    const grant = (familyId: string, label: string, permissions: object) =>
      admin!.query(
        `INSERT INTO family_access (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
         VALUES ($1, $2, $3, $4::jsonb, true, 'active')`,
        [
          ownerId,
          familyId,
          `goaldir-${label}-${stamp}@example.test`,
          JSON.stringify(permissions),
        ]
      );
    await grant(readerId, 'reader', { can_view_reports: true });
    await grant(writerId, 'writer', { can_manage_diary: true });
  });

  // Every test starts from the same rows, so each one can run alone (-t).
  beforeEach(async () => {
    await admin!.query(
      'DELETE FROM user_nutrient_goal_preferences WHERE user_id = $1',
      [ownerId]
    );
    await admin!.query(
      `INSERT INTO user_nutrient_goal_preferences (user_id, nutrient_key, goal_type, target_min, target_max)
       VALUES ($1, 'calories', 'maximum', NULL, NULL),
              ($1, 'carbs', 'target', 180, 220),
              ($1, 'sodium', 'minimum', NULL, NULL)`,
      [ownerId]
    );
  });

  afterAll(async () => {
    try {
      if (admin && ownerId) {
        await admin.query('DELETE FROM "user" WHERE id = ANY($1)', [
          [ownerId, strangerId, readerId, writerId].filter(Boolean),
        ]);
      }
    } finally {
      admin?.release();
      await endPool();
    }
  });

  it('sets, changes and resets several directions in one call', async () => {
    await withFixedActor(ownerId, () =>
      nutrientGoalPreferenceService.setGoalPreferences(ownerId, [
        { nutrientKey: 'calories', goalType: 'minimum' },
        {
          nutrientKey: 'carbs',
          goalType: 'target',
          targetMin: 150,
          targetMax: 200,
        },
        { nutrientKey: 'protein', goalType: 'maximum' },
        { nutrientKey: 'sodium', goalType: 'default' },
      ])
    );
    expect(await rowsFor(ownerId)).toEqual([
      {
        nutrient_key: 'calories',
        goal_type: 'minimum',
        target_min: null,
        target_max: null,
      },
      {
        nutrient_key: 'carbs',
        goal_type: 'target',
        target_min: 150,
        target_max: 200,
      },
      {
        nutrient_key: 'protein',
        goal_type: 'maximum',
        target_min: null,
        target_max: null,
      },
    ]);

    const effective = await withFixedActor(ownerId, () =>
      nutrientGoalPreferenceService.getEffectiveGoalTypes(ownerId, {
        markDefaults: true,
      })
    );
    expect(effective.calories).toEqual({
      goalType: 'minimum',
      targetMin: undefined,
      targetMax: undefined,
    });
    expect(effective.sodium).toEqual({ goalType: 'maximum', isDefault: true });
  });

  it('writes nothing when one row is refused', async () => {
    const before = await rowsFor(ownerId);
    await expect(
      withFixedActor(ownerId, () =>
        nutrientGoalPreferenceRepository.setNutrientGoalPreferences(ownerId, [
          {
            nutrientKey: 'protein',
            goalType: 'maximum',
            targetMin: null,
            targetMax: null,
          },
          // Violates the target band CHECK constraint.
          {
            nutrientKey: 'fat',
            goalType: 'target',
            targetMin: null,
            targetMax: null,
          },
        ])
      )
    ).rejects.toMatchObject({ code: '23514' });
    expect(await rowsFor(ownerId)).toEqual(before);
  });

  it("refuses to write another user's directions without access", async () => {
    const before = await rowsFor(ownerId);
    await expect(
      withFixedActor(strangerId, () =>
        nutrientGoalPreferenceRepository.setNutrientGoalPreferences(ownerId, [
          {
            nutrientKey: 'calories',
            goalType: 'minimum',
            targetMin: null,
            targetMax: null,
          },
        ])
      )
    ).rejects.toThrow();
    expect(await rowsFor(ownerId)).toEqual(before);
  });

  it('refuses a reset by a family member who may only read', async () => {
    const before = await rowsFor(ownerId);
    await expect(
      withFixedActor(readerId, () =>
        nutrientGoalPreferenceService.setGoalPreferences(ownerId, [
          { nutrientKey: 'calories', goalType: 'default' },
        ])
      )
    ).rejects.toMatchObject({ code: '42501' });
    expect(await rowsFor(ownerId)).toEqual(before);
  });

  it('lets a family member who manages the diary set and reset directions', async () => {
    await withFixedActor(writerId, () =>
      nutrientGoalPreferenceService.setGoalPreferences(ownerId, [
        { nutrientKey: 'protein', goalType: 'maximum' },
        { nutrientKey: 'calories', goalType: 'default' },
      ])
    );
    const rows = await rowsFor(ownerId);
    expect(rows.map((row) => row.nutrient_key)).toEqual([
      'carbs',
      'protein',
      'sodium',
    ]);
  });

  it('treats resetting a direction that was never set as done', async () => {
    await expect(
      withFixedActor(ownerId, () =>
        nutrientGoalPreferenceService.setGoalPreferences(ownerId, [
          { nutrientKey: 'iron', goalType: 'default' },
        ])
      )
    ).resolves.toBeUndefined();
  });

  it('refuses a reset by someone with no access at all', async () => {
    const before = await rowsFor(ownerId);
    await expect(
      withFixedActor(strangerId, () =>
        nutrientGoalPreferenceService.setGoalPreferences(ownerId, [
          { nutrientKey: 'calories', goalType: 'default' },
        ])
      )
    ).rejects.toMatchObject({ code: '42501' });
    expect(await rowsFor(ownerId)).toEqual(before);
  });
});
