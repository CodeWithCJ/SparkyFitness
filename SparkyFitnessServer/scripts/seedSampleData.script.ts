import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { MAX_DEMO_SEED_DAYS } from '../services/demoSeed/seedUtils.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../.env') });

/**
 * Replaces the sample data of an existing account, for screenshots or a test
 * account. The same thing Admin > User Management does with its
 * "Reset sample data" button, for a server you cannot open in a browser.
 *
 *   npx tsx scripts/seedSampleData.script.ts you@example.com [days]
 *
 * It clears the account's records first, like the button does. The account
 * and its login stay; cycle setup, goal settings and display choices go back
 * to their defaults.
 */

async function main(): Promise<number> {
  const email = process.argv[2];
  const rawDays = process.argv[3] ?? '120';

  if (!email) {
    console.error(
      'Usage: npx tsx scripts/seedSampleData.script.ts <email> [days]'
    );
    return 1;
  }

  const days = Number(rawDays);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DEMO_SEED_DAYS) {
    console.error(
      `[days] must be a whole number from 1 to ${MAX_DEMO_SEED_DAYS}.`
    );
    return 1;
  }

  // Loaded after dotenv, because the pool reads its settings when imported.
  const { getSystemClient } = await import('../db/poolManager.js');
  const { default: userRepository } =
    await import('../models/userRepository.js');
  const { seedSampleDataForUser } =
    await import('../services/demoSeedService.js');
  const { log } = await import('../config/logging.js');

  const user = await userRepository.findUserByEmail(email);
  if (!user) {
    console.error(`No account found for ${email}`);
    return 1;
  }

  console.log(
    `This replaces every food, water, workout, sleep, weight, medication, cycle, fasting, lab, immunization, symptom, mood, oral care, journal and chat record in ${email}.`
  );
  console.log(
    'The account and its login stay; cycle setup, goal settings and display choices go back to their defaults.'
  );

  const result = await seedSampleDataForUser(user.id, days);

  const client = await getSystemClient();
  try {
    const counts = await client.query(
      `SELECT
         (SELECT count(*) FROM food_entries WHERE user_id = $1) AS food_entries,
         (SELECT count(*) FROM exercise_entries WHERE user_id = $1) AS workouts,
         (SELECT count(*) FROM water_intake_entries WHERE user_id = $1) AS water,
         (SELECT count(*) FROM sleep_entries WHERE user_id = $1) AS sleep,
         (SELECT count(*) FROM check_in_measurements WHERE user_id = $1) AS measurements,
         (SELECT count(*) FROM fasting_logs WHERE user_id = $1) AS fasts,
         (SELECT count(*) FROM medications WHERE user_id = $1) AS meds`,
      [user.id]
    );
    console.log('Seeded', email);
    console.log(
      '  days spread:',
      result.days,
      'food copies:',
      result.foodEntries
    );
    console.log('  totals:', JSON.stringify(counts.rows[0]));
    log('info', `[SEED] Sample data written for ${email}`);
  } finally {
    client.release();
  }

  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
