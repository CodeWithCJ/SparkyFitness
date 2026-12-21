// Bulk "Sync from source" jobs: queue management and the background worker that
// refreshes each selected personal food from its provider, then updates the
// person's own meal snapshots and (when opted in) diary entries.

import {
  FOOD_SOURCE_SYNC_MAX_FOODS,
  type ActiveFoodSourceSyncResponse,
  type FoodSourceSyncJob,
  type FoodSourceSyncJobResponse,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { isShuttingDown } from '../utils/shutdownHooks.js';
import preferenceService from './preferenceService.js';
import foodRepository from '../models/foodRepository.js';
import foodCoreService from './foodCoreService.js';
import foodSourceSyncRepository, {
  type FoodSourceSyncJobItemRow,
  type FoodSourceSyncJobRow,
} from '../models/foodSourceSyncRepository.js';
import {
  resolveFoodProviderSource,
  fetchRefreshedProviderFood,
} from './foodProviderRefreshService.js';
import {
  planFoodRefresh,
  type ExistingFoodForSync,
  type ExistingVariantForSync,
  type ProviderFoodForSync,
} from './foodSourceSyncPlan.js';
import { OpenFoodFactsProductReadRateLimitError } from './openFoodFactsProductReadRateLimitService.js';
import { ValidationError } from '../utils/errors.js';

/** Items one worker tick will process before returning; the rest wait for the next tick. */
export const FOOD_SOURCE_SYNC_TICK_ITEM_LIMIT = 60;
/** Items processed at the same time inside one tick (OFF still paces itself). */
export const FOOD_SOURCE_SYNC_CONCURRENCY = 3;

type SerializedJob = FoodSourceSyncJob;

function serializeJob(
  job: FoodSourceSyncJobRow,
  items: FoodSourceSyncJobItemRow[]
): SerializedJob {
  return {
    id: job.id,
    status: job.status,
    options: job.options,
    total_items: job.total_items,
    processed_items: job.processed_items,
    updated_items: job.updated_items,
    unchanged_items: job.unchanged_items,
    skipped_items: job.skipped_items,
    failed_items: job.failed_items,
    error: job.error,
    created_at: new Date(job.created_at).toISOString(),
    started_at: job.started_at ? new Date(job.started_at).toISOString() : null,
    finished_at: job.finished_at
      ? new Date(job.finished_at).toISOString()
      : null,
    items: items.map((item) => ({
      food_id: item.food_id,
      food_name: item.food_name,
      provider_type: item.provider_type,
      status: item.status,
      outcome: item.outcome,
      reason: item.reason,
      detail: item.detail,
      diary_entries_updated: item.diary_entries_updated,
    })),
  };
}

export async function startFoodSourceSync(
  userId: string,
  input: {
    foodIds: string[];
    updateDiaryEntries?: boolean;
    syncDiaryPhotos?: boolean;
  }
): Promise<FoodSourceSyncJobResponse> {
  const uniqueFoodIds = [...new Set(input.foodIds)];
  if (uniqueFoodIds.length === 0) {
    throw new ValidationError('Select at least one food to sync.');
  }
  if (uniqueFoodIds.length > FOOD_SOURCE_SYNC_MAX_FOODS) {
    throw new ValidationError(
      `Too many foods selected (maximum ${FOOD_SOURCE_SYNC_MAX_FOODS}).`
    );
  }
  // Diary photos are a stricter opt-in under diary entry sync.
  const updateDiaryEntries = input.updateDiaryEntries === true;
  const syncDiaryPhotos = updateDiaryEntries && input.syncDiaryPhotos === true;

  const foods = await foodSourceSyncRepository.getOwnedFoodsForSync(
    userId,
    uniqueFoodIds
  );
  if (foods.length !== uniqueFoodIds.length) {
    throw new ValidationError('Some selected foods are not in your library.');
  }
  const result = await foodSourceSyncRepository.createFoodSourceSyncJob(
    userId,
    foods,
    {
      update_diary_entries: updateDiaryEntries,
      sync_diary_photos: syncDiaryPhotos,
    }
  );
  return {
    job: serializeJob(result.job, result.items),
    already_active: result.alreadyActive,
  };
}

export async function getActiveFoodSourceSync(
  userId: string
): Promise<ActiveFoodSourceSyncResponse> {
  const active =
    await foodSourceSyncRepository.getActiveFoodSourceSyncJob(userId);
  return { job: active ? serializeJob(active.job, active.items) : null };
}

export async function getFoodSourceSyncJob(
  userId: string,
  jobId: string
): Promise<FoodSourceSyncJobResponse> {
  const result = await foodSourceSyncRepository.getFoodSourceSyncJob(
    userId,
    jobId
  );
  if (!result) {
    throw Object.assign(new Error('Food source sync job not found.'), {
      status: 404,
    });
  }
  return { job: serializeJob(result.job, result.items) };
}

export async function cancelFoodSourceSync(
  userId: string,
  jobId: string
): Promise<FoodSourceSyncJobResponse> {
  const result = await foodSourceSyncRepository.requestCancelFoodSourceSyncJob(
    userId,
    jobId
  );
  if (!result) {
    throw Object.assign(new Error('Food source sync job not found.'), {
      status: 404,
    });
  }
  return { job: serializeJob(result.job, result.items) };
}

interface ItemOutcome {
  outcome: 'updated' | 'unchanged' | 'skipped' | 'failed';
  reason: string | null;
  detail: unknown | null;
  diaryEntriesUpdated: number;
  deferred?: false;
}

interface DeferredOutcome {
  deferred: true;
}

type ProcessItemResult = ItemOutcome | DeferredOutcome;

function outcome(
  result: 'updated' | 'unchanged' | 'skipped' | 'failed',
  reason: string | null = null,
  detail: unknown | null = null,
  diaryEntriesUpdated: number = 0
): ItemOutcome {
  return { outcome: result, reason, detail, diaryEntriesUpdated };
}

function isRateLimitError(error: unknown): boolean {
  return (
    error instanceof OpenFoodFactsProductReadRateLimitError ||
    (error instanceof Error &&
      error.name === 'OpenFoodFactsProductReadRateLimitError')
  );
}

async function processSyncItem(
  job: {
    id: string;
    user_id: string;
    options: { update_diary_entries: boolean; sync_diary_photos: boolean };
  },
  item: FoodSourceSyncJobItemRow
): Promise<ProcessItemResult> {
  if (!item.provider_type) {
    return outcome('skipped', 'no_source');
  }
  const food = await foodRepository.getFoodById(item.food_id, job.user_id);
  if (!food || food.user_id !== job.user_id) {
    return outcome('skipped', 'food_not_found');
  }
  const variants = await foodRepository.getFoodVariantsByFoodId(
    item.food_id,
    job.user_id
  );

  const source = await resolveFoodProviderSource({
    credentialUserId: job.user_id,
    dataUserId: job.user_id,
    food: food as unknown as ExistingFoodForSync,
  });
  if (!source.ok) {
    return outcome('skipped', source.reason);
  }

  const prefs = await preferenceService
    .getUserPreferences(job.user_id, job.user_id)
    .catch(() => null);
  const language = prefs?.language || 'en';

  let refreshed: ProviderFoodForSync | null;
  try {
    refreshed = (await fetchRefreshedProviderFood({
      credentialUserId: job.user_id,
      dataUserId: job.user_id,
      providerType: source.providerType,
      externalId: source.externalId,
      providerId: source.providerId,
      language,
    })) as unknown as ProviderFoodForSync | null;
  } catch (error) {
    if (isRateLimitError(error)) {
      // Open Food Facts paces reads and asked us to wait; put the item back
      // for the next tick instead of counting it as a failure.
      return { deferred: true };
    }
    log(
      'warn',
      `Food source sync: provider fetch failed for food ${item.food_id}:`,
      error instanceof Error ? error.message : String(error)
    );
    return outcome('failed', 'provider_error');
  }
  if (!refreshed) {
    return outcome('skipped', 'source_not_found');
  }

  const plan = planFoodRefresh({
    food: food as unknown as ExistingFoodForSync,
    variants: variants as unknown as ExistingVariantForSync[],
    providerFood: refreshed,
    providerType: source.providerType,
  });
  if (plan.action === 'skip') {
    return outcome('skipped', plan.reason ?? 'missing_core_nutrition');
  }

  if (Object.keys(plan.foodUpdates).length > 0) {
    await foodRepository.updateFood(
      item.food_id,
      job.user_id,
      plan.foodUpdates as unknown as Parameters<
        typeof foodRepository.updateFood
      >[2]
    );
  }
  for (const variantUpdate of plan.variantUpdates) {
    await foodRepository.updateFoodVariant(
      variantUpdate.id,
      variantUpdate.fields,
      job.user_id
    );
  }
  // Own meal ingredient snapshots always follow the refreshed food; meal plans
  // and templates read the live food, and other people's meals are untouched.
  await foodSourceSyncRepository.updateOwnMealFoodSnapshotsForFood(
    job.user_id,
    item.food_id
  );

  let diaryEntriesUpdated = 0;
  if (job.options.update_diary_entries) {
    const snapshot = await foodCoreService.updateFoodEntriesSnapshot(
      job.user_id,
      item.food_id,
      '',
      job.options.sync_diary_photos
    );
    diaryEntriesUpdated = snapshot.updatedEntries ?? 0;
  }

  const detail = plan.warnings.length > 0 ? { warnings: plan.warnings } : null;
  return outcome(
    plan.hasChanges ? 'updated' : 'unchanged',
    null,
    detail,
    diaryEntriesUpdated
  );
}

async function processJob(
  job: {
    id: string;
    user_id: string;
    options: { update_diary_entries: boolean; sync_diary_photos: boolean };
  },
  budget: number
): Promise<{ processed: number; deferred: boolean }> {
  let processed = 0;
  let stop = false;
  let deferred = false;

  const worker = async () => {
    while (!stop && !deferred && processed < budget && !isShuttingDown()) {
      const item = await foodSourceSyncRepository.claimNextFoodSourceSyncItem(
        job.id
      );
      if (!item) return;
      try {
        const result = await processSyncItem(job, item);
        if (result.deferred) {
          await foodSourceSyncRepository.deferFoodSourceSyncItem(item.id);
          deferred = true;
          stop = true;
          return;
        }
        await foodSourceSyncRepository.completeFoodSourceSyncItem(
          item.id,
          result.outcome,
          result.reason,
          result.detail,
          result.diaryEntriesUpdated
        );
      } catch (error) {
        log(
          'error',
          `Food source sync: failed to apply refresh for food ${item.food_id}:`,
          error instanceof Error ? error.message : String(error)
        );
        await foodSourceSyncRepository
          .completeFoodSourceSyncItem(
            item.id,
            'failed',
            'update_failed',
            null,
            0
          )
          .catch(() => undefined);
      }
      processed += 1;
    }
  };

  const workerCount = Math.min(FOOD_SOURCE_SYNC_CONCURRENCY, budget);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return { processed, deferred };
}

/**
 * One scheduler tick: sweep stale work, then claim jobs with pending items and
 * process up to `maxItems` of them. Deferred Open Food Facts items wait for a
 * later tick.
 */
export async function runFoodSourceSyncTick(
  options: { maxItems?: number } = {}
): Promise<{ processed: number }> {
  const maxItems = options.maxItems ?? FOOD_SOURCE_SYNC_TICK_ITEM_LIMIT;
  try {
    await foodSourceSyncRepository.sweepFoodSourceSyncJobs();
  } catch (error) {
    log(
      'warn',
      'Food source sync: sweep failed:',
      error instanceof Error ? error.message : String(error)
    );
  }

  let totalProcessed = 0;
  while (totalProcessed < maxItems && !isShuttingDown()) {
    const jobId = await foodSourceSyncRepository.claimNextFoodSourceSyncJob();
    if (!jobId) break;
    const job =
      await foodSourceSyncRepository.getFoodSourceSyncJobForWorker(jobId);
    if (!job) break;
    try {
      const result = await processJob(job, maxItems - totalProcessed);
      totalProcessed += result.processed;
      await foodSourceSyncRepository.refreshFoodSourceSyncJobProgress(jobId);
      if (result.deferred) break;
    } catch (error) {
      log(
        'error',
        `Food source sync: job ${jobId} failed:`,
        error instanceof Error ? error.message : String(error)
      );
      await foodSourceSyncRepository
        .failFoodSourceSyncJob(jobId, 'The sync job could not be processed.')
        .catch(() => undefined);
    }
  }
  return { processed: totalProcessed };
}

export default {
  startFoodSourceSync,
  getActiveFoodSourceSync,
  getFoodSourceSyncJob,
  cancelFoodSourceSync,
  runFoodSourceSyncTick,
};
