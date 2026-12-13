import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../.env') });

import { getSystemClient } from '../db/poolManager.js';
import userRepository from '../models/userRepository.js';
import { seedSampleDataForUser } from '../services/demoSeedService.js';
import { log } from '../config/logging.js';

/**
 * Fills an existing account with sample data, for screenshots or a test
 * account. The same thing Admin > User Management does with its
 * "Add sample data" button, for a server you cannot open in a browser.
 *
 *   npx tsx scripts/seedSampleData.script.ts you@example.com [days]
 *
 * It adds data. It never deletes anything.
 */

async function main(): Promise<void> {
  const email = process.argv[2];
  const days = Number(process.argv[3] ?? 21);

  if (!email) {
    console.error(
      'Usage: npx tsx scripts/seedSampleData.script.ts <email> [days]'
    );
    process.exit(1);
  }

  const user = await userRepository.findUserByEmail(email);
  if (!user) {
    console.error(`No account found for ${email}`);
    process.exit(1);
  }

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
    process.exit(0);
  }
}

void main();
