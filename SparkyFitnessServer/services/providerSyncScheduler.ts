import { scheduleJob, type ScheduledTask } from './scheduledJobs.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import withingsServiceCentral from './withingsService.js';
import garminService from './garminService.js';
import { getGarminSyncPhaseErrors } from './garminSyncResult.js';
import fitbitService from './fitbitService.js';
import ouraService from './ouraService.js';
import huaweiService from './huaweiService.js';
import dexcomService from './dexcomService.js';
import polarService from './polarService.js';
import corosService from './corosService.js';
import stravaService from './stravaService.js';
import googleHealthService from './googleHealthService.js';
import hevyService from '../integrations/hevy/hevyService.js';
import hevyProviderRepository from '../integrations/hevy/hevyProviderRepository.js';
import liftosaurService from '../integrations/liftosaur/liftosaurService.js';
import intervalsService from '../integrations/intervals/intervalsService.js';
import zeppBridgeService from '../integrations/zeppbridge/zeppBridgeService.js';
import { log } from '../config/logging.js';
import { GARMIN_PROVIDER_TYPES } from '@workspace/shared';
import { startProviderSync } from './providerSyncClaim.js';
import { isShuttingDown } from '../utils/shutdownHooks.js';
import {
  compareDays,
  instantHourMinute,
  instantToDay,
} from '@workspace/shared';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

export interface ProviderSyncTarget {
  id: string;
  user_id: string;
  is_active: boolean;
  sync_frequency?: string | null;
  last_sync_at?: Date | string | null;
}

export interface ProviderSyncConfig {
  name: string;
  types: string[];
  cronExpression?: string;
  isDue?: (provider: ProviderSyncTarget) => Promise<boolean>;
  sync: (provider: ProviderSyncTarget) => Promise<void>;
  /**
   * What an on-demand sync runs instead of `sync`. Only needed where `sync`
   * also decides whether the account is due.
   */
  syncNow?: (provider: ProviderSyncTarget) => Promise<void>;
}

async function syncHevyAccount(p: ProviderSyncTarget): Promise<void> {
  await hevyService.syncHevyData(p.user_id, p.user_id, false, p.id);
}

async function isHevySyncDue(p: ProviderSyncTarget): Promise<boolean> {
  if (p.sync_frequency === 'hourly') return true;
  if (p.sync_frequency !== 'daily') return false;
  const timezone = await loadUserTimezone(p.user_id);
  const now = new Date();
  if (instantHourMinute(now, timezone).hour < 21) return false;
  if (!p.last_sync_at) return true;
  const lastSyncAt = new Date(p.last_sync_at);
  if (Number.isNaN(lastSyncAt.getTime())) return true;
  const dayOrder = compareDays(
    instantToDay(lastSyncAt, timezone),
    instantToDay(now, timezone)
  );
  return (
    dayOrder < 0 ||
    (dayOrder === 0 && instantHourMinute(lastSyncAt, timezone).hour < 21)
  );
}

const updateLastSyncIfComplete = async (
  name: string,
  p: ProviderSyncTarget,
  failedRequiredFetches: string[],
  failedItems = 0
): Promise<void> => {
  const failures = [...failedRequiredFetches];
  if (failedItems > 0) failures.push(`${failedItems} items not saved`);
  if (failures.length === 0) {
    await externalProviderRepository.updateProviderLastSync(p.id, new Date());
  } else {
    log(
      'warn',
      `[CRON] ${name} sync is incomplete for user ${p.user_id}; last_sync_at not updated: ${failures.join(', ')}`
    );
  }
};

export const PROVIDER_SYNC_CONFIGS: readonly ProviderSyncConfig[] = [
  {
    name: 'Withings',
    types: ['withings'],
    sync: async (p) => {
      const result = await withingsServiceCentral.syncWithingsData(
        p.user_id,
        'scheduled'
      );
      await updateLastSyncIfComplete(
        'Withings',
        p,
        result.failedRequiredFetches
      );
    },
  },
  {
    name: 'Garmin',
    types: [...GARMIN_PROVIDER_TYPES],
    sync: async (p) => {
      const result = await garminService.syncGarminData(p.user_id, 'scheduled');
      const failedPhases = getGarminSyncPhaseErrors(result);
      if (failedPhases.length === 0) {
        await externalProviderRepository.updateProviderLastSync(
          p.id,
          new Date()
        );
      } else {
        log(
          'warn',
          `[CRON] Garmin sync completed with failed phases for user ${p.user_id}; last_sync_at not updated: ${failedPhases.join(', ')}`
        );
      }
    },
  },
  {
    name: 'Fitbit',
    types: ['fitbit'],
    sync: async (p) => {
      await fitbitService.syncFitbitData(p.user_id, 'scheduled');
      await externalProviderRepository.updateProviderLastSync(p.id, new Date());
    },
  },
  {
    name: 'Oura',
    types: ['oura'],
    sync: async (p) => {
      const result = await ouraService.syncOuraData(p.user_id, 'scheduled');
      await updateLastSyncIfComplete(
        'Oura',
        p,
        result.failedRequiredFetches,
        result.workoutsFailed
      );
    },
  },
  {
    name: 'Huawei Health',
    types: ['huawei'],
    sync: async (p) => {
      const result = await huaweiService.syncHuaweiData(p.user_id, 'scheduled');
      await updateLastSyncIfComplete(
        'Huawei Health',
        p,
        result.failedRequiredFetches,
        result.workoutsFailed
      );
    },
  },
  {
    // Each run re-reads from two days before the last successful sync (30 days
    // on the first one), so readings Dexcom delivers late are picked up. The
    // service moves last_sync_at itself, only while the link it read is current.
    name: 'Dexcom',
    types: ['dexcom'],
    sync: async (p) => {
      await dexcomService.syncDexcomData(p.user_id, 'scheduled');
    },
  },
  {
    name: 'Strava',
    types: ['strava'],
    sync: async (p) => {
      const result = await stravaService.syncStravaData(p.user_id, 'scheduled');
      await updateLastSyncIfComplete(
        'Strava',
        p,
        result.failedRequiredFetches,
        result.activitiesFailed
      );
    },
  },
  {
    name: 'Polar',
    types: ['polar'],
    sync: async (p) => {
      await polarService.syncPolarData(p.user_id, 'scheduled', p.id);
      await externalProviderRepository.updateProviderLastSync(p.id, new Date());
    },
  },
  {
    name: 'COROS',
    types: ['coros_mcp'],
    sync: async (p) => {
      const result = await corosService.syncCorosData(
        p.user_id,
        'scheduled',
        p.id
      );
      await updateLastSyncIfComplete(
        'COROS',
        p,
        result.deferred > 0
          ? [
              ...result.failedRequiredFetches,
              `${result.deferred} deferred downloads`,
            ]
          : result.failedRequiredFetches,
        result.activitiesFailed
      );
    },
  },
  {
    name: 'Google Health',
    types: ['googlehealth'],
    sync: async (p) => {
      const result = await googleHealthService.syncGoogleHealthData(
        p.user_id,
        'scheduled'
      );
      await updateLastSyncIfComplete(
        'Google Health',
        p,
        result.failedRequiredFetches
      );
    },
  },
  {
    name: 'Hevy',
    types: ['hevy'],
    isDue: isHevySyncDue,
    sync: async (p) => {
      // The callback runs after acquiring the account's sync claim. An earlier
      // account may have taken a long time, so discard the batch's stale state.
      const current = await hevyProviderRepository.getSyncSettings(
        p.user_id,
        p.id
      );
      if (!current?.is_active || !(await isHevySyncDue(current))) return;
      await syncHevyAccount(p);
    },
    syncNow: syncHevyAccount,
  },
  {
    name: 'Liftosaur',
    types: ['liftosaur'],
    sync: async (p) => {
      await liftosaurService.syncLiftosaurData(
        p.user_id,
        p.user_id,
        false,
        p.id
      );
    },
  },
  {
    // The cron is hourly, but sync_frequency decides whether a provider is due.
    // Each run covers yesterday and today in the user's timezone.
    name: 'Intervals.icu',
    types: ['intervals'],
    sync: async (p) => {
      await intervalsService.syncIntervalsData(p.user_id, p.user_id, p.id);
    },
  },
  {
    // Pulls from the user's own ZeppBridge server; each run re-reads the last
    // 3 days (30 on the first sync) so whole days are always rewritten.
    name: 'ZeppBridge',
    types: ['zeppbridge'],
    sync: async (p) => {
      await zeppBridgeService.syncZeppBridgeData(p.user_id, p.user_id, p.id);
    },
  },
];

// The cron fires on the hour and a sync finishes a few minutes later, so
// last_sync_at lands just past the hour. A 24 h threshold would then miss the
// same tick the next day and push the daily sync back an hour every day; 23 h
// does not.
const DAILY_SYNC_INTERVAL_MS = 23 * 60 * 60 * 1000;

export const isProviderSyncDue = (
  provider: Pick<ProviderSyncTarget, 'sync_frequency' | 'last_sync_at'>,
  now: Date = new Date()
): boolean => {
  if (provider.sync_frequency === 'manual') return false;
  if (provider.sync_frequency !== 'daily') return true;
  if (!provider.last_sync_at) return true;
  const lastSyncMs = new Date(provider.last_sync_at).getTime();
  if (Number.isNaN(lastSyncMs)) return true;
  return now.getTime() - lastSyncMs >= DAILY_SYNC_INTERVAL_MS;
};

export const runProviderSync = async (
  config: ProviderSyncConfig
): Promise<void> => {
  try {
    const providerBatches = await Promise.all(
      config.types.map((type) =>
        externalProviderRepository.getProvidersByType(type)
      )
    );
    const providers = providerBatches.flat() as unknown as ProviderSyncTarget[];

    for (const provider of providers) {
      if (isShuttingDown()) {
        log(
          'info',
          `[CRON] ${config.name} sync stopped for shutdown before user ${provider.user_id}.`
        );
        return;
      }
      if (!provider.is_active) continue;
      try {
        const isDue = config.isDue
          ? await config.isDue(provider)
          : isProviderSyncDue(provider);
        if (!isDue) {
          if (!config.isDue && provider.sync_frequency === 'daily') {
            log(
              'debug',
              `[CRON] ${config.name} sync skipped for user ${provider.user_id}: daily sync already ran in the last 23 hours.`
            );
          }
          continue;
        }
        const started = await startProviderSync(
          { userId: provider.user_id, providerId: provider.id },
          () => config.sync(provider)
        );
        if (started) {
          await started.running;
        } else {
          log(
            'info',
            `[CRON] ${config.name} sync skipped for user ${provider.user_id}: another sync for this account is still running.`
          );
        }
      } catch (error) {
        log(
          'error',
          `[CRON] ${config.name} sync failed for user ${provider.user_id}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  } catch (error) {
    log(
      'error',
      `[CRON] ${config.name} sync task failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

export const scheduleProviderSync = (
  config: ProviderSyncConfig
): ScheduledTask => {
  // Returning the run lets noOverlap skip a tick while this instance's previous
  // pass is still going; a pass on another instance skips the accounts this
  // one is syncing, since each sync claims its account.
  return scheduleJob(
    `provider-sync:${config.name.toLowerCase().replace(/\s+/g, '-')}`,
    config.cronExpression ?? '0 * * * *',
    () => runProviderSync(config),
    { noOverlap: true }
  );
};

export const startProviderSyncSchedulers = (): ScheduledTask[] => {
  return PROVIDER_SYNC_CONFIGS.map((config) => scheduleProviderSync(config));
};
