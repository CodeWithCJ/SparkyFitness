/**
 * Sends the water logged in SparkyFitness to Garmin Connect, so the watch's
 * hydration widget and Garmin's charts show it.
 *
 * Opt-in (`user_preferences.garmin_push_water`). Garmin keeps one running
 * total per day and every log adds to it, so a day is sent as the difference
 * between the water logged here and what `garmin_water_pushes` says was sent
 * before (a negative change takes a deleted drink back off). Only water
 * logged in the app itself is sent, never a provider's, so nothing that came
 * from Garmin or another app is echoed. The Garmin sync takes the sent water
 * back off Garmin's total (`subtractPushedWater`), so a drink logged here is
 * not counted twice once Garmin's total is synced back.
 */
import { addDays, todayInZone } from '@workspace/shared';
import * as pushRepo from '../../models/garminWaterPushRepository.js';
import { loadUserTimezone } from '../../utils/timezoneLoader.js';
import { log } from '../../config/logging.js';
import { isShuttingDown } from '../../utils/shutdownHooks.js';
import { startProviderSync } from '../../services/providerSyncClaim.js';
import garminConnectService from './garminConnectService.js';

const PUSH_DAYS = 3;

/** Garmin totals at or under this, once the sent water is taken off, hold nothing of Garmin's own. */
const MIN_OWN_ML = 1;

export class GarminWaterPushError extends Error {
  statusCode = 502;
}

/**
 * Sends the changes of the three days ending on `endDate` (default today in
 * the user's timezone). Records every day Garmin took before it reports a
 * day Garmin refused, so a retry never adds a day twice.
 */
export async function pushWater(
  userId: string,
  endDate?: string
): Promise<{ sent: number }> {
  // The manual route calls this directly, so the opt-in is checked here too.
  if (!(await pushRepo.getPushSetting(userId))) return { sent: 0 };
  const { start, end } = await pushWindow(userId, endDate);
  const days = await pushRepo.getWaterDaysToPush(userId, start, end);
  if (days.length === 0) return { sent: 0 };

  const { results, error } = await garminConnectService.pushWaterChanges(
    userId,
    days.map((d) => ({
      date: d.entry_date,
      change_ml: Math.round((d.water_ml - d.sent_ml) * 1000) / 1000,
    }))
  );
  const byDate = new Map(results.map((r) => [r.date, r]));
  await pushRepo.upsertPushes(
    userId,
    days
      .filter((d) => byDate.has(d.entry_date))
      .map((d) => {
        const result = byDate.get(d.entry_date);
        // A day Garmin took only part of records just that part, so the
        // retry sends the rest and not the whole change again.
        return {
          entry_date: d.entry_date,
          water_ml:
            result?.status === 'partial'
              ? d.sent_ml + result.change_ml
              : d.water_ml,
        };
      })
  );
  const sent = results.filter((r) => r.status === 'sent').length;
  log(
    'info',
    `[garminWaterPush] User ${userId}: water of ${sent} day(s) sent to Garmin for ${start} to ${end}.`
  );
  if (error) throw new GarminWaterPushError(error);
  return { sent };
}

async function pushWindow(
  userId: string,
  endDate?: string
): Promise<{ start: string; end: string }> {
  const end = endDate ?? todayInZone(await loadUserTimezone(userId));
  return { start: addDays(end, -(PUSH_DAYS - 1)), end };
}

async function hasWaterToPush(userId: string): Promise<boolean> {
  const { start, end } = await pushWindow(userId);
  return (await pushRepo.getWaterDaysToPush(userId, start, end)).length > 0;
}

type HydrationEntry = Record<string, unknown>;

/**
 * Takes what this app sent off each day of Garmin's hydration totals before
 * they are stored, so the stored Garmin water is only what was logged on
 * Garmin. A day left with nothing of Garmin's own is dropped from the list
 * and its stored Garmin water removed. Days this app never sent to pass
 * through unchanged.
 */
export async function subtractPushedWater(
  userId: string,
  hydration: HydrationEntry[] | undefined
): Promise<HydrationEntry[] | undefined> {
  if (!Array.isArray(hydration) || hydration.length === 0) return hydration;
  const days = hydration
    .map((h) => h.date)
    .filter((d): d is string => typeof d === 'string');
  const sentByDay = await pushRepo.getSentWaterByDays(userId, days);
  if (sentByDay.size === 0) return hydration;

  const kept: HydrationEntry[] = [];
  const emptied: string[] = [];
  for (const entry of hydration) {
    const day = typeof entry.date === 'string' ? entry.date : undefined;
    const sent = day ? sentByDay.get(day) : undefined;
    const total = Number(entry.hydration);
    if (!day || sent === undefined || !Number.isFinite(total)) {
      kept.push(entry);
      continue;
    }
    const own = total - sent;
    if (own <= MIN_OWN_ML) {
      emptied.push(day);
    } else {
      kept.push({ ...entry, hydration: Math.round(own * 1000) / 1000 });
    }
  }
  await pushRepo.deleteGarminWaterForDays(userId, emptied);
  return kept;
}

/**
 * Called when the Garmin account is unlinked or replaced by another one: what
 * was sent belongs to the old account, and the owner's opt-in was for it, so
 * the record is dropped and sending is off until it is turned on again.
 */
export async function resetForNewAccount(userId: string): Promise<void> {
  await pushRepo.setPushSetting(userId, false);
  await pushRepo.clearPushes(userId);
}

export function setPushEnabled(
  userId: string,
  enabled: boolean
): Promise<boolean> {
  return pushRepo.setPushSetting(userId, enabled);
}

export async function getPushStatus(userId: string): Promise<{
  pushWater: boolean;
  pushedDays: number;
  pushedSince: string | null;
}> {
  const [enabled, summary] = await Promise.all([
    pushRepo.getPushSetting(userId),
    pushRepo.getPushSummary(userId),
  ]);
  return {
    pushWater: enabled,
    pushedDays: summary.days,
    pushedSince: summary.since,
  };
}

/**
 * Hourly job: send every opted-in user's changed days. Garmin is only asked
 * when a day changed, so an hour with no new drink costs nothing. Never throws.
 */
export async function runScheduledWaterPush(): Promise<void> {
  let users: { user_id: string; provider_id: string }[];
  try {
    users = await pushRepo.getUsersWithPushEnabled();
  } catch (error) {
    log('error', '[CRON] Garmin water push failed to start:', error);
    return;
  }
  for (const { user_id, provider_id } of users) {
    // The user being pushed finishes; no further Garmin requests start.
    if (isShuttingDown()) break;
    try {
      // Nothing changed: no claim, so the hour's Garmin sync is never
      // turned away for a push with nothing to send.
      if (!(await hasWaterToPush(user_id))) continue;
      // Shutdown may have begun while that was read: start nothing new.
      if (isShuttingDown()) break;
      // Claimed like a sync, so a push and a Garmin sync of the same account
      // never run at once: the sync reads Garmin's total only after the
      // push has recorded what it added.
      const started = await startProviderSync(
        { userId: user_id, providerId: provider_id },
        async () => {
          // Begun while the claim was taken: skip, and the claim is released.
          if (isShuttingDown()) return undefined;
          if (!(await pushRepo.getPushSetting(user_id))) return undefined;
          return pushWater(user_id);
        }
      );
      if (started) await started.running;
    } catch (error) {
      log(
        'error',
        `[CRON] Garmin water push failed for user ${user_id}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}

export default {
  pushWater,
  subtractPushedWater,
  resetForNewAccount,
  runScheduledWaterPush,
  getPushStatus,
  setPushEnabled,
};
