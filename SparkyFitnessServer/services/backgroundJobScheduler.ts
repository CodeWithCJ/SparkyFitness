import { runCoachCheckins } from './coachCheckinService.js';
import { purgeOldAccountEvents } from './accountEventService.js';
import { scheduleJob } from './scheduledJobs.js';
import { scheduleBackupsOnStartup } from './backupScheduler.js';
import { scheduleOpenFoodFactsAutoSyncOnStartup } from './openFoodFactsAutoSyncScheduler.js';
import { startProviderSyncSchedulers } from './providerSyncScheduler.js';
import { cleanupSessions } from '../auth.js';
import { deleteExpiredJobs } from '../models/labReportScanJobRepository.js';
import { deleteExpiredLiveShares } from '../models/liveShareRepository.js';
import { runFoodSourceSyncTick } from './foodSourceSyncService.js';
import { deleteExpiredTickets } from './passkeyTicketService.js';
import { scheduleDemoMidnightReset } from './demoSeedService.js';
import { log } from '../config/logging.js';
import { scheduledJobsDisabled } from '../utils/scheduledJobs.js';
import { backfillSleepScores } from '../models/sleepScoreRepository.js';
import { backfillActivityMapLines } from './activityMapService.js';
import { runRecoveryV4MorningJob } from './recoveryV4MorningJob.js';
import { isShuttingDown } from '../utils/shutdownHooks.js';
import { runNightlyWeightPush } from '../integrations/garminconnect/garminWeightPush.js';
import { runScheduledWaterPush } from '../integrations/garminconnect/garminWaterPush.js';
import { runNightlyNutritionPush } from '../integrations/intervals/intervalsNutritionPush.js';
import {
  finalizePeriods,
  nightlyCatchUp,
  processScoreQueue,
} from './challengeService.js';
import { processXpQueue, queueRecentDays } from './achievementService.js';
import { refreshAwardEvents } from './awardEventService.js';
import { sweepOrphanPhotos } from './social/photoService.js';
import { cleanupExpired as cleanupExpiredMealShares } from './mealShareService.js';

// Backup scheduling is handled by services/backupScheduler.ts
// Session cleanup scheduling
const scheduleSessionCleanup = async () => {
  // Run every day at 3 AM
  scheduleJob('session-cleanup', '0 3 * * *', async () => {
    try {
      await cleanupSessions();
    } catch (error) {
      log('error', '[CRON] Session cleanup failed:', error);
    }
    try {
      const removed = await deleteExpiredTickets();
      if (removed > 0) {
        log(
          'info',
          `[CRON] Removed ${removed} used/expired passkey ticket(s).`
        );
      }
    } catch (error) {
      log('error', '[CRON] Passkey ticket cleanup failed:', error);
    }
  });
  // Photo folders left behind when removing a deleted post's files failed.
  scheduleJob('social-photo-sweep', '40 3 * * *', async () => {
    try {
      await sweepOrphanPhotos();
    } catch (error) {
      log('error', '[CRON] Social photo sweep failed:', error);
    }
  });
  // Lab report scan results are medical data held only briefly after they are
  // read; sweep those and any that were never collected.
  scheduleJob('account-history-cleanup', '30 3 * * *', async () => {
    try {
      await purgeOldAccountEvents();
    } catch (error) {
      log('error', '[CRON] Account history cleanup failed:', error);
    }
  });
  scheduleJob('meal-share-cleanup', '50 3 * * *', async () => {
    try {
      await cleanupExpiredMealShares();
    } catch (error) {
      log('error', '[CRON] Meal share cleanup failed:', error);
    }
  });
  scheduleJob('lab-scan-job-cleanup', '*/15 * * * *', async () => {
    try {
      await deleteExpiredJobs();
    } catch (error) {
      log('error', '[CRON] Lab scan job cleanup failed:', error);
    }
  });
  // Often: these rows hold where someone is.
  scheduleJob('live-share-cleanup', '*/5 * * * *', async () => {
    try {
      await deleteExpiredLiveShares();
    } catch (error) {
      log('error', '[CRON] Live share cleanup failed:', error);
    }
  });
};

// Challenges: score queued member-days every minute (a day is scored once it
// has been quiet for 30 s, so a burst of edits is scored once), re-score the
// last days nightly for steps and late syncs, and freeze finished periods
// hourly once their 48 h late-sync window has passed. Each tick runs on one
// instance; every step is safe to run twice.
const scheduleChallengeJobs = () => {
  scheduleJob(
    'challenge-score-queue',
    '* * * * *',
    async () => {
      try {
        await processScoreQueue();
      } catch (error) {
        log('error', '[CRON] Challenge scoring failed:', error);
      }
    },
    { noOverlap: true }
  );
  scheduleJob('challenge-catch-up', '30 2 * * *', async () => {
    try {
      await nightlyCatchUp();
    } catch (error) {
      log('error', '[CRON] Challenge catch-up failed:', error);
    }
  });
  scheduleJob('challenge-finalize', '15 * * * *', async () => {
    try {
      await finalizePeriods();
    } catch (error) {
      log('error', '[CRON] Challenge finalise failed:', error);
    }
  });
};

// Achievements: score changed days every minute, and the last days again each
// night for late syncs, days that rolled over and weeks that ended.
const scheduleAchievementJobs = () => {
  scheduleJob(
    'achievement-score-queue',
    '* * * * *',
    async () => {
      try {
        await refreshAwardEvents();
        await processXpQueue();
      } catch (error) {
        log('error', '[CRON] Achievement scoring failed:', error);
      }
    },
    { noOverlap: true }
  );
  scheduleJob('achievement-catch-up', '50 2 * * *', async () => {
    try {
      await queueRecentDays();
    } catch (error) {
      log('error', '[CRON] Achievement catch-up failed:', error);
    }
  });
};

// Sparky's sleep score (#3776): scores stored nights that have none yet, in
// batches, until every person's history is done. Each batch only picks nights
// with no score, so it is safe to run twice and resumes where it stopped.
const MAX_SLEEP_SCORE_BATCHES_PER_TICK = 20;
const scheduleSleepScoreBackfill = () => {
  scheduleJob(
    'sleep-score-backfill',
    '*/10 * * * *',
    async () => {
      try {
        for (let i = 0; i < MAX_SLEEP_SCORE_BATCHES_PER_TICK; i += 1) {
          if (isShuttingDown()) break;
          const scored = await backfillSleepScores();
          if (scored === 0) break;
        }
      } catch (error) {
        log('error', '[CRON] Sleep score backfill failed:', error);
      }
    },
    { noOverlap: true }
  );
};

// Activity map: works out the thinned line of every stored GPS track that has
// none or an outdated one, newest first. Safe to run twice; it resumes where it
// stopped.
const MAX_ACTIVITY_MAP_BATCHES_PER_TICK = 20;
const scheduleActivityMapBackfill = () => {
  scheduleJob(
    'activity-map-backfill',
    '5-59/10 * * * *',
    async () => {
      try {
        for (let i = 0; i < MAX_ACTIVITY_MAP_BATCHES_PER_TICK; i += 1) {
          if (isShuttingDown()) break;
          const filled = await backfillActivityMapLines();
          if (filled === 0) break;
        }
      } catch (error) {
        log('error', '[CRON] Activity map backfill failed:', error);
      }
    },
    { noOverlap: true }
  );
};

/** Registers every scheduled background job after the database is initialized. */
export async function scheduleBackgroundJobs(): Promise<void> {
  if (scheduledJobsDisabled()) {
    log(
      'info',
      '[CRON] Scheduled jobs disabled on this instance (SPARKY_FITNESS_DISABLE_SCHEDULED_JOBS=true).'
    );
    return;
  }
  scheduleBackupsOnStartup();
  await scheduleOpenFoodFactsAutoSyncOnStartup();
  scheduleSessionCleanup();
  startProviderSyncSchedulers();
  scheduleJob(
    'intervals-nutrition-push',
    '45 23 * * *',
    runNightlyNutritionPush,
    {
      noOverlap: true,
    }
  );
  scheduleJob('garmin-weight-push', '50 23 * * *', runNightlyWeightPush, {
    noOverlap: true,
  });
  // Hourly, so a drink reaches the watch the same day; a person with no new
  // drink costs one database read and no call to Garmin.
  scheduleJob('garmin-water-push', '25 * * * *', runScheduledWaterPush, {
    noOverlap: true,
  });
  scheduleDemoMidnightReset();
  scheduleChallengeJobs();
  scheduleAchievementJobs();
  scheduleSleepScoreBackfill();
  scheduleActivityMapBackfill();
  scheduleJob('recovery-v4-morning', '*/5 * * * *', runRecoveryV4MorningJob, {
    noOverlap: true,
  });
  // AI coaches (#2013): each person's check-in times are checked every
  // minute; a slot is claimed once, so it runs on one instance.
  scheduleJob(
    'ai-coach-checkins',
    '* * * * *',
    async () => {
      try {
        await runCoachCheckins();
      } catch (error) {
        log('error', '[CRON] AI coach check-ins failed:', error);
      }
    },
    { noOverlap: true }
  );
  // Bulk food source sync: process queued jobs in small batches. Work is
  // claimed per item, so overlapping ticks and multiple instances are safe.
  scheduleJob(
    'food-source-sync',
    '*/15 * * * * *',
    async () => {
      try {
        await runFoodSourceSyncTick();
      } catch (error) {
        log('error', '[CRON] Food source sync failed:', error);
      }
    },
    { noOverlap: true }
  );
}
