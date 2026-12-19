/**
 * Sends weight (and body fat, when known) to Garmin Connect so a weigh-in
 * logged in SparkyFitness shows on the watch and in Garmin's own charts.
 *
 * Opt-in (`user_preferences.garmin_push_weight`). garmin_weight_pushes records
 * what was sent per day, so a weigh-in goes once and a changed value goes
 * again. Weigh-ins that came from Garmin in the first place are never echoed
 * back: the Garmin service skips a day whose Garmin weigh-in is within 0.15 kg
 * of ours, so a synced weight does not turn into a duplicate.
 */
import { addDays, todayInZone } from '@workspace/shared';
import * as pushRepo from '../../models/garminWeightPushRepository.js';
import { loadUserTimezone } from '../../utils/timezoneLoader.js';
import { log } from '../../config/logging.js';
import { startProviderSync } from '../../services/providerSyncClaim.js';
import garminConnectService from './garminConnectService.js';

const PUSH_DAYS = 3;

/**
 * Sends the weigh-ins of the three days ending on `endDate` (default today in
 * the user's timezone) that Garmin has not been sent or that changed.
 */
export async function pushWeight(
  userId: string,
  endDate?: string
): Promise<{ sent: number; alreadyOnGarmin: number }> {
  // The manual route calls this directly, so the opt-in is checked here too.
  if (!(await pushRepo.getPushSetting(userId))) {
    return { sent: 0, alreadyOnGarmin: 0 };
  }
  const end = endDate ?? todayInZone(await loadUserTimezone(userId));
  const start = addDays(end, -(PUSH_DAYS - 1));
  const weighIns = await pushRepo.getWeighInsToPush(userId, start, end);
  if (weighIns.length === 0) return { sent: 0, alreadyOnGarmin: 0 };

  const results = await garminConnectService.pushWeighIns(
    userId,
    weighIns.map((w) => ({
      date: w.entry_date,
      weight_kg: w.weight_kg,
      body_fat_percentage: w.body_fat_percentage,
      previous_weight_kg: w.previous_weight_kg ?? null,
      previous_body_fat_percentage: w.previous_body_fat_percentage ?? null,
    }))
  );
  // Logged only for days Garmin answered for, after it accepted or had them.
  const answered = new Set(results.map((r) => r.date));
  await pushRepo.upsertPushes(
    userId,
    weighIns.filter((w) => answered.has(w.entry_date))
  );
  const sent = results.filter((r) => r.status === 'sent').length;
  log(
    'info',
    `[garminWeightPush] User ${userId}: ${sent} weigh-in(s) sent to Garmin for ${start} to ${end}.`
  );
  return { sent, alreadyOnGarmin: results.length - sent };
}

export function setPushEnabled(
  userId: string,
  enabled: boolean
): Promise<boolean> {
  return pushRepo.setPushSetting(userId, enabled);
}

export async function getPushStatus(userId: string): Promise<{
  pushWeight: boolean;
  pushedDays: number;
  pushedSince: string | null;
}> {
  const [enabled, summary] = await Promise.all([
    pushRepo.getPushSetting(userId),
    pushRepo.getPushSummary(userId),
  ]);
  return {
    pushWeight: enabled,
    pushedDays: summary.days,
    pushedSince: summary.since,
  };
}

/** Nightly job: send every opted-in user's last three days. Never throws. */
export async function runNightlyWeightPush(): Promise<void> {
  let users: { user_id: string; provider_id: string }[];
  try {
    users = await pushRepo.getUsersWithPushEnabled();
  } catch (error) {
    log('error', '[CRON] Garmin weight push failed to start:', error);
    return;
  }
  for (const { user_id, provider_id } of users) {
    try {
      const started = await startProviderSync(
        { userId: user_id, providerId: provider_id },
        // The user list is read once; turning it off since then stops the push.
        async () => {
          if (!(await pushRepo.getPushSetting(user_id))) return undefined;
          return pushWeight(user_id);
        }
      );
      if (started) await started.running;
    } catch (error) {
      log(
        'error',
        `[CRON] Garmin weight push failed for user ${user_id}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}

export default {
  pushWeight,
  runNightlyWeightPush,
  getPushStatus,
  setPushEnabled,
};
