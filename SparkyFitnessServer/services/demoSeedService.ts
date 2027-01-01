import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import bcrypt from 'bcryptjs';
import { scheduleJob, type ScheduledTask } from './scheduledJobs.js';
import type { PoolClient } from 'pg';
import { getSystemClient } from '../db/poolManager.js';
import { lockAccountChatsForDelete } from '../models/chatRepository.js';
import userRepository from '../models/userRepository.js';
import { log } from '../config/logging.js';
import { todayInZone, addDays } from '@workspace/shared';
import {
  DEMO_ACCOUNT_MARKER,
  getDemoEmail,
  isDemoEmail,
  isDemoMode,
} from '../middleware/demoGuardMiddleware.js';

import { createDefaultNutrientPreferencesForUser } from './nutrientDisplayPreferenceService.js';
import { lockWaterAggregates } from '../models/measurementRepository.js';
import { lockRecoveryV4Snapshots } from '../models/recoveryV4MorningRepository.js';
import {
  DEFAULT_DEMO_SEED_DAYS,
  normalizeSeedDays,
} from './demoSeed/seedUtils.js';
import { insertHealthSeedData } from './demoSeed/healthSeedData.js';
import { insertClinicalSeedData } from './demoSeed/clinicalSeedData.js';
import { insertActivitySeedData } from './demoSeed/activitySeedData.js';
import { insertNutritionSeedData } from './demoSeed/nutritionSeedData.js';
import {
  demoAiServiceId,
  insertGoalsAndOnboarding,
  insertLifestyleSeedData,
} from './demoSeed/lifestyleSeedData.js';
import {
  assertDemoFamilyIdentitiesAvailable,
  cleanupFamilyAndChallengeSeed,
  demoSeedChallengeIds,
  insertFamilyAndChallenges,
} from './demoSeed/familySeedData.js';
import {
  UPLOADS_BASE_DIR,
  resolveUploadPathWithinRoot,
} from '../utils/uploadsPath.js';
import { lockSampleDataAccount } from '../utils/sampleDataLock.js';

import crypto from 'crypto';

/**
 * Confirms an account is the seeded demo sandbox before anything destructive
 * touches it. Fails closed on purpose: `ensureUserInitialization` inserts
 * profiles without a bio, so every real account has a NULL marker. Treating an
 * absent marker as "safe" would let the seed overwrite, and the purge delete,
 * a genuine user who happens to hold the configured demo address.
 */
async function hasDemoMarker(
  client: PoolClient,
  userId: string
): Promise<boolean> {
  const profileRes = await client.query(
    'SELECT bio FROM profiles WHERE id = $1',
    [userId]
  );
  const bio: unknown = profileRes.rows[0]?.bio;
  return typeof bio === 'string' && bio.includes(DEMO_ACCOUNT_MARKER);
}

/**
 * Writes the sandbox marker on its own connection so it commits independently
 * of the seeding transaction. Only ever called on the path where this process
 * just created the account, so an account that predates demo mode is never
 * marked and stays protected by the guard.
 */
async function stampDemoMarker(userId: string): Promise<void> {
  const client = await getSystemClient();
  try {
    await client.query(
      `UPDATE profiles
         SET bio = $2, is_demo_account = true, updated_at = NOW()
       WHERE id = $1`,
      [userId, `${DEMO_ACCOUNT_MARKER} — Daily sandbox resetting at 00:00 UTC`]
    );
  } finally {
    client.release();
  }
}

/**
 * Seed, reset and purge each rewrite the demo account, so server instances
 * (and a demo login racing the daily reset) take turns. Transaction-scoped,
 * so it is released by COMMIT, ROLLBACK or a lost connection. Whoever waits
 * re-reads the account after the holder committed.
 */
async function lockDemoAccount(client: PoolClient): Promise<void> {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('sparkyfitness:demo'))"
  );
}

// Generated once per process when no server secret is configured, so the
// credential stays stable for the lifetime of the server without ever being
// derivable from the source.
let randomFallbackPassword: string | null = null;

function getRuntimeFallbackPassword(): string {
  const secretKey =
    process.env.BETTER_AUTH_SECRET ||
    process.env.SPARKY_FITNESS_API_ENCRYPTION_KEY;

  // Derive from the server secret when there is one: deterministic, so every
  // replica and every restart agrees on the credential.
  if (secretKey) {
    return (
      crypto
        .createHmac('sha256', secretKey)
        .update('sparky-demo-user-key:' + getDemoEmail())
        .digest('hex') + '!1Aa'
    );
  }

  if (!randomFallbackPassword) {
    randomFallbackPassword = crypto.randomBytes(32).toString('hex') + '!1Aa';
    log(
      'warn',
      '[DEMO] Neither BETTER_AUTH_SECRET nor SPARKY_FITNESS_API_ENCRYPTION_KEY is set. ' +
        'Generating a random in-memory demo password; set SPARKY_FITNESS_DEMO_PASSWORD for a stable credential.'
    );
  }
  return randomFallbackPassword;
}

export function getDemoCredentials(): {
  email: string;
  fullName: string;
  password: string;
} {
  return {
    email: getDemoEmail(),
    fullName: 'Demo User',
    password:
      process.env.SPARKY_FITNESS_DEMO_PASSWORD?.trim() ||
      getRuntimeFallbackPassword(),
  };
}

interface DeferredDemoFiles {
  directories: string[];
  files: string[];
}

/**
 * Collects upload paths for the account without touching disk. Deletion runs
 * only after the cleanup transaction commits, so a rollback keeps the files.
 */
async function collectDemoUploadedFiles(
  client: PoolClient,
  userId: string
): Promise<DeferredDemoFiles> {
  const directories: string[] = [];
  const files: string[] = [];
  try {
    const baseUploadsDir = UPLOADS_BASE_DIR;

    const foodEntryRes = await client.query(
      'SELECT id FROM food_entries WHERE user_id = $1',
      [userId]
    );
    const allowedFoodEntriesDir = path.resolve(baseUploadsDir, 'food_entries');
    for (const row of foodEntryRes.rows as { id?: unknown }[]) {
      if (typeof row.id !== 'string' && typeof row.id !== 'number') continue;
      const entryDir = path.resolve(
        baseUploadsDir,
        'food_entries',
        String(row.id)
      );
      if (entryDir.startsWith(allowedFoodEntriesDir + path.sep)) {
        directories.push(entryDir);
      }
    }

    const foodsRes = await client.query(
      'SELECT id FROM foods WHERE user_id = $1',
      [userId]
    );
    const allowedFoodsDir = path.resolve(baseUploadsDir, 'foods');
    for (const row of foodsRes.rows as { id?: unknown }[]) {
      if (typeof row.id !== 'string' && typeof row.id !== 'number') continue;
      const foodDir = path.resolve(baseUploadsDir, 'foods', String(row.id));
      if (foodDir.startsWith(allowedFoodsDir + path.sep)) {
        directories.push(foodDir);
      }
    }

    const allowedCheckInDir = path.resolve(baseUploadsDir, 'check-in');
    const checkInDir = path.resolve(baseUploadsDir, 'check-in', userId);
    if (checkInDir.startsWith(allowedCheckInDir + path.sep)) {
      directories.push(checkInDir);
    }

    const allowedExerciseDir = path.resolve(baseUploadsDir, 'exercise_entries');
    const exerciseRes = await client.query(
      'SELECT image_url FROM exercise_entries WHERE user_id = $1 AND image_url IS NOT NULL',
      [userId]
    );
    for (const row of exerciseRes.rows as { image_url?: unknown }[]) {
      if (
        typeof row.image_url === 'string' &&
        row.image_url.startsWith('/uploads/exercise_entries/')
      ) {
        const resolvedPath = resolveUploadPathWithinRoot(row.image_url);
        if (
          resolvedPath &&
          resolvedPath.startsWith(allowedExerciseDir + path.sep)
        ) {
          files.push(resolvedPath);
        }
      }
    }
  } catch (error) {
    log('warn', '[DEMO] Error collecting demo user upload files:', error);
  }
  return { directories, files };
}

/**
 * Removes collected upload directories and files after the cleanup transaction
 * has committed, so a rollback keeps the files its restored rows reference.
 */
async function removeDemoUploadedFiles(
  deferred: DeferredDemoFiles
): Promise<void> {
  try {
    for (const dir of deferred.directories) {
      if (fs.existsSync(dir)) {
        await fs.promises
          .rm(dir, { recursive: true, force: true })
          .catch(() => {});
      }
    }
    for (const file of deferred.files) {
      if (fs.existsSync(file)) {
        await fs.promises.unlink(file).catch(() => {});
      }
    }
  } catch (error) {
    log('warn', '[DEMO] Error cleaning up demo user upload files:', error);
  }
}

/**
 * Helper to wipe prior demo user records before re-populating.
 * Scoped strictly to the demo user's ID.
 */
export async function cleanDemoUserData(
  client: PoolClient,
  userId: string
): Promise<DeferredDemoFiles> {
  await lockRecoveryV4Snapshots(client, userId);
  // Collect upload paths now; unlink them only after the transaction commits.
  const deferredFiles = await collectDemoUploadedFiles(client, userId);

  // Remove the seeded family accounts, their access links and the seeded
  // challenges before the rest of the demo data goes.
  await cleanupFamilyAndChallengeSeed(client, userId);

  // Any password-reset token still outstanding for the demo account would let
  // whoever holds it change the shared credential after this reset. They are
  // Better Auth `verification` rows keyed `reset-password:<token>` whose value
  // is the user id, so drop them along with the rest of the account's state.
  await client.query(
    `DELETE FROM verification
      WHERE value = $1
        AND identifier LIKE 'reset-password:%'`,
    [userId]
  );

  // Delete and capture in one statement: only rows this statement removes are unlinked.
  const journalRes = await client.query(
    'DELETE FROM journal_entry_photos WHERE user_id = $1 RETURNING file_path',
    [userId]
  );
  const allowedJournalDir = path.resolve(UPLOADS_BASE_DIR, 'journal');
  for (const row of journalRes.rows as { file_path?: unknown }[]) {
    if (typeof row.file_path !== 'string') continue;
    const resolvedPath = resolveUploadPathWithinRoot(row.file_path);
    if (resolvedPath && resolvedPath.startsWith(allowedJournalDir + path.sep)) {
      deferredFiles.files.push(resolvedPath);
    }
  }

  await client.query('DELETE FROM journal_entries WHERE user_id = $1', [
    userId,
  ]);
  await lockAccountChatsForDelete(client, userId);
  await client.query('DELETE FROM sparky_chat_history WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM sparky_chats WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM injection_entries WHERE user_id = $1', [
    userId,
  ]);
  await client.query(
    'DELETE FROM ai_service_settings WHERE id = $1 AND user_id = $2',
    [demoAiServiceId(userId), userId]
  );
  await client.query('DELETE FROM cycle_daily_entries WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM cycles WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM cycle_settings WHERE user_id = $1', [userId]);
  await client.query(
    'DELETE FROM user_cycle_display_preferences WHERE user_id = $1',
    [userId]
  );
  await client.query('DELETE FROM medication_entries WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM medication_schedules WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM medications WHERE user_id = $1', [userId]);
  await client.query(
    'DELETE FROM user_medication_display_preferences WHERE user_id = $1',
    [userId]
  );
  await client.query(
    'DELETE FROM recovery_v4_morning_snapshots WHERE user_id = $1',
    [userId]
  );
  await client.query(
    'DELETE FROM sleep_entry_stages WHERE entry_id IN (SELECT id FROM sleep_entries WHERE user_id = $1)',
    [userId]
  );
  await client.query('DELETE FROM sleep_entries WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM exercise_entry_hr_zones WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM exercise_entry_laps WHERE user_id = $1', [
    userId,
  ]);
  await client.query(
    'DELETE FROM exercise_entry_gps_points WHERE user_id = $1',
    [userId]
  );
  await client.query(
    'DELETE FROM exercise_entry_activity_details WHERE exercise_entry_id IN (SELECT id FROM exercise_entries WHERE user_id = $1)',
    [userId]
  );
  await client.query(
    'DELETE FROM exercise_entry_sets WHERE exercise_entry_id IN (SELECT id FROM exercise_entries WHERE user_id = $1)',
    [userId]
  );
  await client.query('DELETE FROM exercise_entries WHERE user_id = $1', [
    userId,
  ]);
  // A public exercise of this account can sit in another account's preset, and
  // the preset row would cascade away with it. Keep the exercise while it is in
  // use somewhere else, and drop it on the next reset after that use is gone.
  await client.query(
    `DELETE FROM exercises e
      WHERE e.user_id = $1
        AND NOT EXISTS (
          SELECT 1
            FROM workout_preset_exercises wpe
            JOIN workout_presets wp ON wp.id = wpe.workout_preset_id
           WHERE wpe.exercise_id = e.id
             AND wp.user_id <> $1
        )`,
    [userId]
  );
  await client.query('DELETE FROM water_intake_entries WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM water_intake WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM user_water_containers WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM food_entries WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM food_entry_meals WHERE user_id = $1', [
    userId,
  ]);
  // No separate food_variants delete: fk_food_variants_food_id cascades with
  // the food, and a variant of a food kept for another account must stay.
  // The saved meals go with their ingredients, before the foods they point at.
  await client.query('DELETE FROM meals WHERE user_id = $1', [userId]);

  // Same for a public food that another account put in one of its meals.
  await client.query(
    `DELETE FROM foods f
      WHERE f.user_id = $1
        AND NOT EXISTS (
          SELECT 1
            FROM meal_foods mf
            JOIN meals m ON m.id = mf.meal_id
           WHERE mf.food_id = f.id
             AND m.user_id <> $1
        )`,
    [userId]
  );
  await client.query('DELETE FROM user_goals WHERE user_id = $1', [userId]);
  // Keep the profile fields in onboarding_data; only the sampled goal weight
  // and date are seed data.
  await client.query(
    `UPDATE onboarding_data
        SET target_weight = NULL,
            target_weight_date = NULL,
            target_weight_set_on = NULL
      WHERE user_id = $1`,
    [userId]
  );
  // The seed sets the weekly calorie rule; put the default rule back.
  await client.query(
    `UPDATE user_preferences
        SET goal_mode = 'maintain',
            goal_mode_weekly_change_kg = 0,
            updated_at = NOW()
      WHERE user_id = $1
        AND goal_mode = 'weekly'
        AND goal_mode_weekly_change_kg = -0.25`,
    [userId]
  );
  await client.query('DELETE FROM check_in_measurements WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM fasting_logs WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM symptom_entries WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM mindfulness_sessions WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM oral_care_sessions WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM bowel_movements WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM bowel_no_movement_days WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM immunizations WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM lab_results WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM lab_reports WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM mood_entries WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM vitals_entries WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM health_metric_samples WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM daily_health_metrics WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM custom_measurements WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM custom_categories WHERE user_id = $1', [
    userId,
  ]);
  await client.query('DELETE FROM workout_presets WHERE user_id = $1', [
    userId,
  ]);
  // Achievements start again with the new data.
  for (const table of [
    'xp_daily',
    'xp_weekly',
    'xp_bests',
    'user_badges',
    'xp_leaderboard_members',
    'xp_score_queue',
    'xp_profile',
  ]) {
    await client.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
  }
  return deferredFiles;
}

/**
 * Checks that the demo sandbox's generated family addresses are not owned by
 * other accounts, before a reset deletes files or rows.
 */
async function assertDemoFamilyIdentitiesForAccount(
  client: PoolClient,
  userId: string
): Promise<void> {
  if (!isDemoMode()) return;
  const emailRes = await client.query(
    'SELECT email FROM "user" WHERE id = $1',
    [userId]
  );
  const email: unknown = emailRes.rows[0]?.email;
  if (typeof email === 'string' && isDemoEmail(email)) {
    await assertDemoFamilyIdentitiesAvailable(client, userId, email);
  }
}

let activeSeedPromise: Promise<string> | null = null;

/**
 * Ensures the demo user exists and is populated with rich sample data.
 */
export async function seedDemoUser(): Promise<string> {
  if (activeSeedPromise) {
    return activeSeedPromise;
  }

  activeSeedPromise = (async () => {
    const { email, fullName, password } = getDemoCredentials();
    const client = await getSystemClient();

    try {
      await client.query('BEGIN');
      // Before the lookup, so a seed waiting here finds the account the one
      // ahead of it created instead of creating a second.
      await lockDemoAccount(client);

      const user = await userRepository.findUserByEmail(email);
      let userId: string;

      const hashedPassword = await bcrypt.hash(password, 10);

      if (!user) {
        log('info', `[DEMO] Creating demo user account: ${email}`);
        userId = uuidv4();
        // Take the sample lock after the demo lock, before the account exists,
        // so a sample reset cannot interleave with this seed.
        await lockSampleDataAccount(client, userId);
        await assertDemoFamilyIdentitiesAvailable(client, userId, email);
        await userRepository.createUser(
          userId,
          email,
          hashedPassword,
          fullName,
          'user'
        );
        log('info', `[DEMO] Demo user account created with ID: ${userId}`);
        // Stamp the sandbox marker immediately, outside this transaction.
        // createUser commits on its own client, so the account survives a
        // rollback while everything below does not. Without the marker written
        // just as durably, a seed that fails partway leaves a committed demo
        // account that the safety guard can never touch again, and demo mode
        // stays wedged until someone edits the database by hand.
        await stampDemoMarker(userId);
      } else {
        userId = user.id;
        // Same order as resetDemoUserData: demo lock first, then sample lock.
        await lockSampleDataAccount(client, userId);

        // Verify safety marker before modifying credentials or wiping data
        if (!(await hasDemoMarker(client, userId))) {
          log(
            'error',
            `[DEMO] Safety guard prevented modifying non-demo user with email ${email}`
          );
          throw new Error(
            `Safety check failed: Account ${email} already exists and is not marked as a demo sandbox account. ` +
              'Set SPARKY_FITNESS_DEMO_EMAIL to an address that is not in use.'
          );
        }

        await assertDemoFamilyIdentitiesAvailable(client, userId, email);

        // An install made before the demo account was kept from being an
        // admin may have promoted it. Only after the marker check: an unmarked
        // account belongs to a real person.
        await client.query(
          "UPDATE \"user\" SET role = 'user', updated_at = NOW() WHERE id = $1 AND role IS DISTINCT FROM 'user'",
          [userId]
        );
        // Mark the account for the first-admin trigger (see
        // 20261222120000_first_admin_ignores_demo_accounts.sql).
        await client.query(
          'UPDATE profiles SET is_demo_account = true WHERE id = $1',
          [userId]
        );

        // Ensure the password hash matches the configured demo password in account table
        const updateRes = await client.query(
          'UPDATE "account" SET password = $1, updated_at = NOW() WHERE user_id = $2 AND provider_id = \'credential\'',
          [hashedPassword, userId]
        );
        if ((updateRes?.rowCount ?? 0) === 0) {
          // account_id is the user's id, not the email -- Better Auth matches
          // the credential account on `accountId === user.id`, so an email here
          // makes demo sign-in fail with "User not found".
          await client.query(
            'INSERT INTO "account" (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, NOW(), NOW())',
            [userId, 'credential', userId, hashedPassword]
          );
        }
      }

      // Scoped clean of prior records before re-populating fresh daily data
      const deferredFiles = await cleanDemoUserData(client, userId);

      // 1. Update profile with realistic demo user details (valid columns in `profiles`)
      await client.query(
        `UPDATE profiles
         SET full_name = $2,
             date_of_birth = '1995-05-15',
             gender = 'male',
             bio = $3,
             updated_at = NOW()
         WHERE id = $1`,
        [
          userId,
          fullName,
          `${DEMO_ACCOUNT_MARKER} — Daily sandbox resetting at 00:00 UTC`,
        ]
      );

      // 2. Mark onboarding complete so demo user jumps straight into the app
      await client.query(
        `INSERT INTO onboarding_status (user_id, onboarding_complete, created_at, updated_at)
         VALUES ($1, true, NOW(), NOW())
         ON CONFLICT (user_id) DO UPDATE SET onboarding_complete = true, updated_at = NOW()`,
        [userId]
      );

      // 3. Ensure user preferences are initialized
      await client.query(
        `INSERT INTO user_preferences (user_id, timezone, water_display_unit, created_at, updated_at)
         VALUES ($1, 'UTC', 'ml', NOW(), NOW())
         ON CONFLICT (user_id) DO NOTHING`,
        [userId]
      );

      // 4. Initialize default nutrient display preferences
      await createDefaultNutrientPreferencesForUser(userId);

      // 5. Populate or refresh demo fitness records
      const seededFamily = await populateDemoDataForUser(userId, client);

      await client.query('COMMIT');
      await removeDemoUploadedFiles(deferredFiles);
      if (seededFamily) await scoreSeededChallenges(userId);
      log('info', `[DEMO] Demo data successfully initialized for ${email}`);
      return userId;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      log('error', '[DEMO] Failed to seed demo user data:', error);
      throw error;
    } finally {
      client.release();
    }
  })().finally(() => {
    activeSeedPromise = null;
  });

  return activeSeedPromise;
}

/**
 * Populates sample data (health history, workouts, labs, medications, cycles,
 * journal, chat, nutrition and water) relative to today.
 */
export async function populateDemoDataForUser(
  userId: string,
  client: PoolClient,
  // A caller that already picked the day passes it in, so the inserts and
  // the water locks use one date even across UTC midnight.
  day?: string,
  days: number = DEFAULT_DEMO_SEED_DAYS
): Promise<boolean> {
  const today = day ?? todayInZone('UTC');
  const seedDays = normalizeSeedDays(days);

  // Family members, their access, the challenges and the demo AI provider
  // belong to the demo sandbox only: other accounts that use the sample-data
  // reset keep theirs and keep their AI settings.
  let demoEmail: string | null = null;
  if (isDemoMode()) {
    const emailRes = await client.query(
      'SELECT email FROM "user" WHERE id = $1',
      [userId]
    );
    const email: unknown = emailRes.rows[0]?.email;
    if (typeof email === 'string' && isDemoEmail(email)) demoEmail = email;
  }

  await insertGoalsAndOnboarding(client, userId, today);
  await insertHealthSeedData(client, userId, today, seedDays);
  await insertClinicalSeedData(client, userId, today, seedDays);
  await insertActivitySeedData(client, userId, today, seedDays);
  await insertNutritionSeedData(client, userId, today, seedDays);
  await insertLifestyleSeedData(client, userId, today, demoEmail !== null);

  if (!demoEmail) return false;
  await insertFamilyAndChallenges(client, userId, demoEmail, today);
  return true;
}

/**
 * Scores the seeded challenge days right after the seed commits so the
 * Challenges page has standings without waiting for the next queue tick.
 */
async function scoreSeededChallenges(ownerUserId: string): Promise<void> {
  try {
    const { processScoreQueue } = await import('./challengeService.js');
    await processScoreQueue(demoSeedChallengeIds(ownerUserId));
  } catch (error) {
    log('warn', '[DEMO] Challenge scoring after seed did not run:', error);
  }
}

/**
 * Resets the demo user's records strictly scoped to their user ID (WHERE user_id = demo_id).
 * Does not touch any other users or system tables.
 */
export async function resetDemoUserData(): Promise<void> {
  const email = getDemoEmail();
  const user = await userRepository.findUserByEmail(email);

  if (!user) {
    log(
      'info',
      `[DEMO RESET] Demo user not found for email ${email}. Re-creating...`
    );
    await seedDemoUser();
    return;
  }

  const client = await getSystemClient();
  try {
    const userId = user.id;
    await client.query('BEGIN');
    await lockDemoAccount(client);
    // A sample reset or removal on this account takes the same per-account
    // lock, so the daily reset cannot interleave with one.
    await lockSampleDataAccount(client, userId);
    // Also false when a purge removed the account while this waited.
    if (!(await hasDemoMarker(client, userId))) {
      await client.query('ROLLBACK');
      log(
        'warn',
        `[DEMO RESET] Skipping reset: Account ${email} does not carry the demo identity marker.`
      );
      return;
    }

    await assertDemoFamilyIdentitiesAvailable(client, userId, email);

    log(
      'info',
      `[DEMO RESET] Performing daily scoped reset for demo user ${userId}...`
    );

    // Strict scoped deletion for demo user only
    const deferredFiles = await cleanDemoUserData(client, userId);

    // Re-seed fresh relative entries
    const seededFamily = await populateDemoDataForUser(userId, client);

    await client.query('COMMIT');
    await removeDemoUploadedFiles(deferredFiles);
    if (seededFamily) await scoreSeededChallenges(userId);
    log(
      'info',
      `[DEMO RESET] Daily scoped reset completed successfully for demo user ${userId}`
    );
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    log('error', '[DEMO RESET] Failed to reset demo user data:', error);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Purges the demo user if present. Called on startup when SPARKY_FITNESS_DEMO_MODE is not true.
 */
export async function purgeDemoUserIfExists(): Promise<void> {
  const email = getDemoEmail();
  try {
    const user = await userRepository.findUserByEmail(email);
    if (user) {
      const client = await getSystemClient();
      try {
        await client.query('BEGIN');
        await lockDemoAccount(client);
        if (!(await hasDemoMarker(client, user.id))) {
          await client.query('ROLLBACK');
          log(
            'warn',
            `[DEMO] Skipping purge: Account ${email} does not carry the demo identity marker. Leaving it untouched.`
          );
          return;
        }

        log(
          'info',
          `[DEMO] Demo mode disabled — purging demo user ${email} (${user.id})...`
        );
        const deferredFiles = await cleanDemoUserData(client, user.id);
        // On this connection: a delete on another one would wait for the rows
        // this transaction has just deleted, and this transaction for it.
        await client.query('DELETE FROM "user" WHERE id = $1', [user.id]);
        await client.query('COMMIT');
        await removeDemoUploadedFiles(deferredFiles);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
      log('info', `[DEMO] Successfully purged demo user ${email}`);
    }
  } catch (error) {
    log('error', '[DEMO] Error during demo user auto-purge:', error);
  }
}

/**
 * Registers an in-process midnight UTC cron job to reset demo user data daily without downtime.
 */
let demoCronTask: ScheduledTask | null = null;

export function scheduleDemoMidnightReset(): void {
  if (!isDemoMode()) return;
  if (demoCronTask) return;

  log('info', '[DEMO] Scheduling in-process daily reset cron at 00:00 UTC');
  demoCronTask = scheduleJob(
    'demo-midnight-reset',
    '0 0 * * *',
    async () => {
      try {
        log(
          'info',
          '[DEMO CRON] Executing scheduled midnight demo data reset...'
        );
        await resetDemoUserData();
      } catch (error) {
        log('error', '[DEMO CRON] Scheduled demo reset failed:', error);
      }
    },
    { timezone: 'UTC' }
  );
}

/**
 * Replaces the sample data of one account: it clears the account's records
 * first, then writes a fresh set relative to today, including health,
 * workouts, labs, medications and nutrition history. One transaction, so a
 * failure leaves the account as it was.
 */
export async function seedSampleDataForUser(
  userId: string,
  days: number = DEFAULT_DEMO_SEED_DAYS
): Promise<{ days: number; foodEntries: number }> {
  const seedDays = normalizeSeedDays(days);
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    // A removal and a reset on the same account take turns, so one of them
    // cannot delete rows the other is still writing.
    await lockSampleDataAccount(client, userId);
    await assertDemoFamilyIdentitiesForAccount(client, userId);

    const today = todayInZone('UTC');

    // A hydration request takes these same locks part way through its own
    // transaction. Take every one this run will touch first, in the order the
    // repository uses, so the cleanup below cannot deadlock against one.
    await lockWaterAggregates(
      client,
      userId,
      Array.from({ length: seedDays + 1 }, (_, offset) => ({
        entryDate: addDays(today, -offset),
        source: 'manual',
      }))
    );

    // Start from a clean account, so a second run does not stack a second set
    // of records on the first.
    const deferredFiles = await cleanDemoUserData(client, userId);
    const seededFamily = await populateDemoDataForUser(
      userId,
      client,
      today,
      seedDays
    );

    let foodEntries = 0;
    const countRes = await client.query(
      'SELECT count(*)::int AS count FROM food_entries WHERE user_id = $1',
      [userId]
    );
    const count = Number(countRes.rows[0]?.count);
    if (Number.isFinite(count)) foodEntries = count;

    await client.query('COMMIT');
    await removeDemoUploadedFiles(deferredFiles);
    if (seededFamily) await scoreSeededChallenges(userId);
    return { days: seedDays, foodEntries };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Removes the food, water, workouts, sleep, weight, medications, cycles,
 * fasting, labs, immunizations, symptoms, mood, oral care, journal, chat and
 * goal records of one account. It is the undo for
 * `seedSampleDataForUser`, and it cannot tell seeded records from the
 * person's own, so it clears all of them for that account.
 */
export async function removeSampleDataForUser(userId: string): Promise<void> {
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    // Wait for a reset of the same account to finish first (see above).
    await lockSampleDataAccount(client, userId);
    const deferredFiles = await cleanDemoUserData(client, userId);
    await client.query('COMMIT');
    await removeDemoUploadedFiles(deferredFiles);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
