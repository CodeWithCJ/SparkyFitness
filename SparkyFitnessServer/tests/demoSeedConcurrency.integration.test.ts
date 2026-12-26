/**
 * Demo seed, reset and purge rebuild one shared account. Two server instances
 * doing so at once (both booting, or a demo login landing on one instance
 * during the midnight reset on another) must take turns: one account, one copy
 * of the sample data, and a credential that never disappears.
 *
 * Each "instance" is a fresh module graph (its own pools and its own in-process
 * seed promise), so nothing in one process can serialize them.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addDays, challengePreset, todayInZone } from '@workspace/shared';
import { DEMO_FAMILY_BIO_MARKER } from '../services/demoSeed/familySeedData.js';

function ownerClient() {
  return new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
}

function appClient() {
  return new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_APP_DB_USER,
    password: process.env.SPARKY_FITNESS_APP_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
}

async function isDbReachable(): Promise<boolean> {
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();

type Instance = {
  demo: typeof import('../services/demoSeedService.js');
  endPool: () => Promise<void>;
};

async function startInstance(): Promise<Instance> {
  vi.resetModules();
  const pool = await import('../db/poolManager.js');
  const demo = await import('../services/demoSeedService.js');
  return { demo, endPool: pool.endPool };
}

describe.runIf(RUN)('demo account across server instances', () => {
  const email = `demo-${randomUUID()}@race.test`;
  const familyEmailPattern = `${email.split('@')[0]}.family.%@demo.invalid`;
  let db: pg.Client;
  let instances: Instance[] = [];

  const users = async () =>
    (
      await db.query<{ id: string }>(
        'SELECT id FROM "user" WHERE LOWER(email) = $1',
        [email]
      )
    ).rows;

  // Row counts the seed's sample data produces for the account.
  const sampleData = async (userId: string) => {
    const { rows } = await db.query<Record<string, number>>(
      `SELECT
         (SELECT count(*)::int FROM food_entries WHERE user_id = $1) AS food_entries,
         (SELECT count(*)::int FROM exercise_entries WHERE user_id = $1) AS exercise_entries,
         (SELECT count(*)::int FROM foods WHERE user_id = $1) AS foods,
         (SELECT count(*)::int FROM sleep_entries WHERE user_id = $1) AS sleep_entries,
         (SELECT count(*)::int FROM check_in_measurements WHERE user_id = $1) AS check_ins,
         (SELECT count(*)::int FROM journal_entries WHERE user_id = $1) AS journal_entries,
         (SELECT count(*)::int FROM sparky_chat_history WHERE user_id = $1) AS chat_messages,
         (SELECT count(*)::int FROM lab_reports WHERE user_id = $1) AS lab_reports,
         (SELECT count(*)::int FROM lab_results WHERE user_id = $1) AS lab_results,
         (SELECT count(*)::int FROM immunizations WHERE user_id = $1) AS immunizations,
         (SELECT count(*)::int FROM symptom_entries WHERE user_id = $1) AS symptoms,
         (SELECT count(*)::int FROM mood_entries WHERE user_id = $1) AS mood_entries,
         (SELECT count(*)::int FROM oral_care_sessions WHERE user_id = $1) AS oral_care,
         (SELECT count(*)::int FROM fasting_logs WHERE user_id = $1) AS fasts,
         (SELECT count(*)::int FROM medications WHERE user_id = $1) AS medications,
         (SELECT count(*)::int FROM injection_entries WHERE user_id = $1) AS injections,
         (SELECT count(*)::int FROM cycles WHERE user_id = $1) AS cycles,
         (SELECT count(*)::int FROM health_metric_samples WHERE user_id = $1) AS health_samples,
         (SELECT count(*)::int FROM custom_measurements WHERE user_id = $1) AS custom_measurements,
         (SELECT count(*)::int FROM onboarding_data WHERE user_id = $1) AS onboarding,
         (SELECT count(*)::int FROM ai_service_settings
            WHERE user_id = $1 AND service_name = 'Sparky Demo AI') AS demo_ai_settings,
         (SELECT count(*)::int FROM "account"
            WHERE user_id = $1 AND provider_id = 'credential') AS credentials,
         (SELECT count(*)::int FROM challenges WHERE owner_user_id = $1) AS challenges,
         (SELECT count(*)::int FROM challenge_members cm
            JOIN challenges c ON c.id = cm.challenge_id
           WHERE c.owner_user_id = $1) AS challenge_members,
         (SELECT count(*)::int FROM family_access WHERE owner_user_id = $1) AS family_access,
         (SELECT count(*)::int FROM "user" u
            JOIN profiles p ON p.id = u.id
           WHERE p.bio = $2 AND LOWER(u.email) LIKE $3) AS family_users,
         (SELECT count(*)::int FROM challenge_daily_scores s
            JOIN challenges c ON c.id = s.challenge_id
           WHERE c.owner_user_id = $1) AS challenge_scores`,
      [userId, DEMO_FAMILY_BIO_MARKER, familyEmailPattern]
    );
    return rows[0];
  };

  // Member-days the scorer stores for the seeded challenges: every member,
  // from the challenge start through the day after today (or its end date).
  const expectedSeededScoreRows = async (userId: string) => {
    const today = todayInZone('UTC');
    const tomorrow = addDays(today, 1);
    const { rows } = await db.query<{
      start_date: string;
      end_date: string | null;
      members: number;
    }>(
      `SELECT TO_CHAR(c.start_date, 'YYYY-MM-DD') AS start_date,
              TO_CHAR(c.end_date, 'YYYY-MM-DD') AS end_date,
              (SELECT count(*)::int FROM challenge_members cm
                WHERE cm.challenge_id = c.id) AS members
         FROM challenges c
        WHERE c.owner_user_id = $1`,
      [userId]
    );
    return rows.reduce((sum, challenge) => {
      const end =
        challenge.end_date && challenge.end_date < tomorrow
          ? challenge.end_date
          : tomorrow;
      const days =
        Math.round(
          (Date.parse(`${end}T00:00:00Z`) -
            Date.parse(`${challenge.start_date}T00:00:00Z`)) /
            86400000
        ) + 1;
      return sum + challenge.members * days;
    }, 0);
  };

  beforeAll(async () => {
    vi.stubEnv('SPARKY_FITNESS_DEMO_MODE', 'true');
    vi.stubEnv('SPARKY_FITNESS_DEMO_EMAIL', email);
    vi.stubEnv('SPARKY_FITNESS_DEMO_PASSWORD', 'race-demo-password-1A!');
    db = ownerClient();
    await db.connect();
    instances = [await startInstance(), await startInstance()];
  });

  afterAll(async () => {
    await db?.query(
      `DELETE FROM "user"
        WHERE LOWER(email) = $1
           OR (LOWER(email) LIKE $2
               AND EXISTS (SELECT 1 FROM profiles p
                            WHERE p.id = "user".id AND p.bio = $3))`,
      [email, familyEmailPattern, DEMO_FAMILY_BIO_MARKER]
    );
    await db?.query(
      `DELETE FROM verification
        WHERE identifier = 'reset-password:demo-family-test'`
    );
    await db?.end().catch(() => {});
    for (const instance of instances) await instance.endPool();
    vi.unstubAllEnvs();
  });

  it('creates one demo account when two instances seed at once', async () => {
    const [a, b] = instances;
    const results = await Promise.allSettled([
      a.demo.seedDemoUser(),
      b.demo.seedDemoUser(),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const ids = results.map((r) => (r as PromiseFulfilledResult<string>).value);
    const rows = await users();
    expect(rows).toHaveLength(1);
    expect(ids).toEqual([rows[0].id, rows[0].id]);

    const counts = await sampleData(rows[0].id);
    expect(counts.credentials).toBe(1);
    expect(counts.food_entries).toBeGreaterThan(0);
    const { rows: mealTypeCounts } = await db.query<{
      name: string;
      entries: number;
    }>(
      `SELECT mt.name, count(*)::int AS entries
         FROM food_entries fe
         JOIN meal_types mt ON mt.id = fe.meal_type_id
        WHERE fe.user_id = $1
        GROUP BY mt.name`,
      [rows[0].id]
    );
    const entriesByMeal = new Map(
      mealTypeCounts.map((row) => [row.name, row.entries])
    );
    for (const mealName of ['breakfast', 'lunch', 'snacks', 'dinner']) {
      expect(entriesByMeal.get(mealName) ?? 0).toBeGreaterThan(0);
    }
    // Every seeded owner row, saved meal and family row carries a provider
    // image URL (foods/meals/food entries store jsonb arrays; exercise rows
    // store JSON text).
    const offPrefix = 'https://images.openfoodfacts.org/images/products/%';
    const exercisePrefix =
      'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/%';
    const { rows: imageIssues } = await db.query<{
      foods_missing: number;
      food_entries_missing: number;
      meals_missing: number;
      meals_seeded: number;
      exercises_missing: number;
      exercise_entries_missing: number;
      family_exercises_missing: number;
      family_workouts_missing: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM foods
           WHERE user_id = $1
             AND COALESCE(images->>0, '') NOT LIKE $4) AS foods_missing,
         (SELECT count(*)::int FROM food_entries
           WHERE user_id = $1
             AND COALESCE(images->>0, '') NOT LIKE $4) AS food_entries_missing,
         (SELECT count(*)::int FROM meals
           WHERE user_id = $1
             AND COALESCE(images->>0, '') NOT LIKE $4) AS meals_missing,
         (SELECT count(*)::int FROM meals
           WHERE user_id = $1) AS meals_seeded,
         (SELECT count(*)::int FROM exercises
           WHERE user_id = $1
             AND COALESCE((images::jsonb)->>0, '') NOT LIKE $5) AS exercises_missing,
         (SELECT count(*)::int FROM exercise_entries
           WHERE user_id = $1
             AND COALESCE((images::jsonb)->>0, '') NOT LIKE $5) AS exercise_entries_missing,
         (SELECT count(*)::int FROM exercises e
            JOIN "user" u ON u.id = e.user_id
            JOIN profiles p ON p.id = u.id
           WHERE p.bio = $2 AND LOWER(u.email) LIKE $3
             AND COALESCE((e.images::jsonb)->>0, '') NOT LIKE $5) AS family_exercises_missing,
         (SELECT count(*)::int FROM exercise_entries ee
            JOIN "user" u ON u.id = ee.user_id
            JOIN profiles p ON p.id = u.id
           WHERE p.bio = $2 AND LOWER(u.email) LIKE $3
             AND COALESCE((ee.images::jsonb)->>0, '') NOT LIKE $5) AS family_workouts_missing`,
      [
        rows[0].id,
        DEMO_FAMILY_BIO_MARKER,
        familyEmailPattern,
        offPrefix,
        exercisePrefix,
      ]
    );
    expect(imageIssues[0]).toEqual({
      foods_missing: 0,
      food_entries_missing: 0,
      meals_missing: 0,
      meals_seeded: 1,
      exercises_missing: 0,
      exercise_entries_missing: 0,
      family_exercises_missing: 0,
      family_workouts_missing: 0,
    });
    expect(counts.journal_entries).toBe(8);
    expect(counts.chat_messages).toBe(6);
    expect(counts.lab_reports).toBe(4);
    expect(counts.lab_results).toBe(56);
    expect(counts.injections).toBeGreaterThan(10);
    expect(counts.demo_ai_settings).toBe(1);
    expect(counts.onboarding).toBe(1);
    expect(counts.challenges).toBe(3);
    expect(counts.challenge_members).toBe(12);
    expect(counts.family_access).toBe(3);
    expect(counts.family_users).toBe(4);
    expect(counts.challenge_scores).toBe(
      await expectedSeededScoreRows(rows[0].id)
    );

    // The demo owner can read its seeded family links through the app role
    // with RLS applied, which is how the Family Access page reads them.
    const app = appClient();
    await app.connect();
    try {
      await app.query('SELECT public.set_app_context($1, $2)', [
        rows[0].id,
        rows[0].id,
      ]);
      const { rows: links } = await app.query<{
        family_email: string;
        status: string;
        is_active: boolean;
      }>(
        `SELECT family_email, status, is_active
           FROM family_access
          WHERE owner_user_id = $1
          ORDER BY family_email`,
        [rows[0].id]
      );
      const local = email.split('@')[0];
      expect(links.map((link) => link.family_email)).toEqual(
        ['kenji', 'maria', 'sarah'].map(
          (key) => `${local}.family.${key}@demo.invalid`
        )
      );
      expect(
        links.every((link) => link.status === 'active' && link.is_active)
      ).toBe(true);
    } finally {
      await app.end();
    }
  });

  it('keeps a hand-made challenge and a real-account family link across reset and removal', async () => {
    const [a] = instances;
    const [{ id: demoId }] = await users();
    const today = todayInZone('UTC');
    const realId = randomUUID();
    const realEmail = `real-${randomUUID()}@race.test`;
    const manualAccessId = randomUUID();
    const manualChallengeId = randomUUID();

    await db.query(
      `INSERT INTO "user" (id, email, name, email_verified, created_at, updated_at)
       VALUES ($1, $2, 'Real Family', true, now(), now())`,
      [realId, realEmail]
    );
    await db.query(
      `INSERT INTO profiles (id, full_name, created_at, updated_at)
       VALUES ($1, 'Real Family', now(), now())`,
      [realId]
    );
    await db.query(
      `INSERT INTO family_access
         (id, owner_user_id, family_user_id, family_email, access_permissions,
          is_active, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, true, 'active', now(), now())`,
      [
        manualAccessId,
        demoId,
        realId,
        realEmail,
        JSON.stringify({ can_manage_checkin: true }),
      ]
    );
    // Starts tomorrow, so the demo's seeded health data does not score it.
    await db.query(
      `INSERT INTO challenges
         (id, owner_user_id, name, description, emoji, template, rules,
          rules_version, start_date, end_date, time_zone, member_limit,
          late_join, created_at, updated_at)
       VALUES ($1, $2, 'My Own Challenge', 'Kept through sample resets',
               '🏆', 'all_rounder', $3::jsonb, 1, $4::date, $5::date, 'UTC',
               50, true, now(), now())`,
      [
        manualChallengeId,
        demoId,
        JSON.stringify(challengePreset('all_rounder').rules),
        addDays(today, 1),
        addDays(today, 2),
      ]
    );
    await db.query(
      `INSERT INTO challenge_members
         (challenge_id, user_id, role, display_name, goal_type)
       VALUES ($1, $2, 'host', 'Demo', 'stay_active')`,
      [manualChallengeId, demoId]
    );
    await db.query(
      `INSERT INTO challenge_rule_changes
         (challenge_id, changed_by_user_id, effective_from, rules)
       VALUES ($1, $2, $3::date, $4::jsonb)`,
      [
        manualChallengeId,
        demoId,
        addDays(today, 1),
        JSON.stringify(challengePreset('all_rounder').rules),
      ]
    );

    const familyId = (
      await db.query<{ id: string }>(
        `SELECT u.id
           FROM "user" u
           JOIN profiles p ON p.id = u.id
          WHERE p.bio = $1 AND LOWER(u.email) LIKE $2
          LIMIT 1`,
        [DEMO_FAMILY_BIO_MARKER, familyEmailPattern]
      )
    ).rows[0]!.id;
    await db.query(
      `INSERT INTO verification (identifier, value, expires_at)
       VALUES ('reset-password:demo-family-test', $1, now() + interval '1 hour')`,
      [familyId]
    );

    await a.demo.resetDemoUserData();

    expect(
      (
        await db.query(
          `SELECT 1 FROM verification
            WHERE identifier = 'reset-password:demo-family-test'`
        )
      ).rowCount
    ).toBe(0);
    const afterReset = await sampleData(demoId);
    expect(afterReset.challenges).toBe(4);
    expect(afterReset.challenge_members).toBe(13);
    expect(afterReset.family_access).toBe(4);
    expect(afterReset.family_users).toBe(4);
    expect(afterReset.challenge_scores).toBe(132);
    expect(
      (
        await db.query('SELECT 1 FROM challenges WHERE id = $1', [
          manualChallengeId,
        ])
      ).rowCount
    ).toBe(1);
    expect(
      (
        await db.query('SELECT 1 FROM family_access WHERE id = $1', [
          manualAccessId,
        ])
      ).rowCount
    ).toBe(1);

    await db.query(
      `INSERT INTO recovery_v4_morning_snapshots (user_id, wake_date, snapshot)
       VALUES ($1, '2000-01-01', '{"date":"2000-01-01","score":50,"status":"ok"}')`,
      [demoId]
    );
    await a.demo.removeSampleDataForUser(demoId);

    expect(
      (
        await db.query(
          'SELECT 1 FROM recovery_v4_morning_snapshots WHERE user_id = $1',
          [demoId]
        )
      ).rowCount
    ).toBe(0);
    const afterRemove = await sampleData(demoId);
    expect(afterRemove.challenges).toBe(1);
    expect(afterRemove.family_access).toBe(1);
    expect(afterRemove.family_users).toBe(0);
    expect(afterRemove.challenge_scores).toBe(0);
    expect(
      (
        await db.query('SELECT 1 FROM challenges WHERE id = $1', [
          manualChallengeId,
        ])
      ).rowCount
    ).toBe(1);
    expect(
      (
        await db.query('SELECT 1 FROM family_access WHERE id = $1', [
          manualAccessId,
        ])
      ).rowCount
    ).toBe(1);

    await db.query('DELETE FROM challenges WHERE id = $1', [manualChallengeId]);
    await db.query('DELETE FROM family_access WHERE id = $1', [manualAccessId]);
    await db.query('DELETE FROM "user" WHERE id = $1', [realId]);
    const blockerId = randomUUID();
    await db.query(
      `INSERT INTO "user" (id, email, name, email_verified, created_at, updated_at)
       VALUES ($1, $2, 'Fixture Blocker', true, now(), now())`,
      [blockerId, `${email.split('@')[0]}.family.sarah@demo.invalid`]
    );
    await expect(a.demo.resetDemoUserData()).rejects.toThrow(
      /fixture address already in use/
    );
    expect((await sampleData(demoId)).challenges).toBe(0);
    expect(await users()).toHaveLength(1);
    await db.query('DELETE FROM "user" WHERE id = $1', [blockerId]);
    await a.demo.resetDemoUserData();
    const restored = await sampleData(demoId);
    expect(restored.challenges).toBe(3);
    expect(restored.family_access).toBe(3);
    expect(restored.family_users).toBe(4);
  });

  it('keeps one copy of the data and the credential when a reset and a re-sync overlap', async () => {
    const [a, b] = instances;
    const [{ id }] = await users();
    const expected = await sampleData(id);

    // Logins only need the account and its credential row; poll them all
    // the way through the overlap.
    let polling = true;
    const missing: number[] = [];
    const poll = (async () => {
      const reader = ownerClient();
      await reader.connect();
      try {
        while (polling) {
          const { rows } = await reader.query(
            `SELECT count(*)::int AS n FROM "user" u
               JOIN "account" a ON a.user_id = u.id AND a.provider_id = 'credential'
              WHERE LOWER(u.email) = $1`,
            [email]
          );
          if (rows[0].n !== 1) missing.push(rows[0].n);
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      } finally {
        await reader.end();
      }
    })();

    const results = await Promise.allSettled([
      a.demo.resetDemoUserData(),
      b.demo.seedDemoUser(),
      a.demo.resetDemoUserData(),
    ]);
    polling = false;
    await poll;

    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'fulfilled',
      'fulfilled',
    ]);
    expect(await users()).toEqual([{ id }]);
    expect(await sampleData(id)).toEqual(expected);
    expect(missing).toEqual([]);
  });

  it('resets seeded challenges even if a host handoff changed their owner', async () => {
    const [a] = instances;
    const demoId = await a.demo.seedDemoUser();
    const { rows: seeded } = await db.query<{ id: string }>(
      'SELECT id FROM challenges WHERE owner_user_id = $1 ORDER BY id LIMIT 1',
      [demoId]
    );
    expect(seeded).toHaveLength(1);
    const { rows: family } = await db.query<{ id: string }>(
      'SELECT id FROM "user" WHERE email = $1',
      [`${email.split('@')[0]}.family.sarah@demo.invalid`]
    );
    expect(family).toHaveLength(1);

    await db.query('UPDATE challenges SET owner_user_id = $1 WHERE id = $2', [
      family[0].id,
      seeded[0].id,
    ]);
    await a.demo.resetDemoUserData();

    const afterReset = await sampleData(demoId);
    expect(afterReset.challenges).toBe(3);
    expect(afterReset.challenge_members).toBe(12);
    expect(afterReset.challenge_scores).toBe(132);
    const { rows: restored } = await db.query<{ owner_user_id: string }>(
      'SELECT owner_user_id FROM challenges WHERE id = $1',
      [seeded[0].id]
    );
    expect(restored[0]?.owner_user_id).toBe(demoId);
  });

  it('purges the account and its data when two instances purge at once', async () => {
    const [a, b] = instances;
    const [{ id }] = await users();
    const results = await Promise.allSettled([
      a.demo.purgeDemoUserIfExists(),
      b.demo.purgeDemoUserIfExists(),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await users()).toEqual([]);
    expect(await sampleData(id)).toEqual({
      food_entries: 0,
      exercise_entries: 0,
      foods: 0,
      sleep_entries: 0,
      check_ins: 0,
      journal_entries: 0,
      chat_messages: 0,
      lab_reports: 0,
      lab_results: 0,
      immunizations: 0,
      symptoms: 0,
      mood_entries: 0,
      oral_care: 0,
      fasts: 0,
      medications: 0,
      injections: 0,
      cycles: 0,
      health_samples: 0,
      custom_measurements: 0,
      onboarding: 0,
      demo_ai_settings: 0,
      credentials: 0,
      challenges: 0,
      challenge_members: 0,
      family_access: 0,
      family_users: 0,
      challenge_scores: 0,
    });
  });
});
