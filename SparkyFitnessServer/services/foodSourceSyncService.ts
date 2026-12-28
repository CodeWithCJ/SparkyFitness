// Bulk "Sync from source" jobs: queue management and the background worker that
// refreshes each selected personal food from its provider, then updates the
// person's own meal snapshots and (when opted in) diary entries.

import type { PoolClient } from 'pg';
import {
  FOOD_SOURCE_SYNC_MAX_FOODS,
  type ActiveFoodSourceSyncResponse,
  type FoodSourceRefreshResult,
  type FoodSourceSyncJob,
  type FoodSourceSyncJobResponse,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { isShuttingDown, trackBackgroundWork } from '../utils/shutdownHooks.js';
import preferenceService from './preferenceService.js';
import customNutrientService from './customNutrientService.js';
import foodRepository from '../models/foodRepository.js';
import foodCoreService, {
  FoodEntriesSnapshotUpdateError,
  type PreloadedSnapshotSource,
} from './foodCoreService.js';
import foodSourceSyncRepository, {
  type FoodSourceSyncJobItemRow,
  type FoodSourceSyncJobRow,
} from '../models/foodSourceSyncRepository.js';
import {
  resolveFoodProviderSource,
  fetchRefreshedProviderFood,
} from './foodProviderRefreshService.js';
import {
  foodSourceLinkMatches,
  planFoodRefresh,
  type ExistingFoodForSync,
  type ExistingVariantForSync,
  type ProviderFoodForSync,
} from './foodSourceSyncPlan.js';
import { OpenFoodFactsProductReadRateLimitError } from './openFoodFactsProductReadRateLimitService.js';
import { ValidationError } from '../utils/errors.js';
import {
  revalidateCustomNutrientMatches,
  type FoodWithProviderNutrients,
} from '../utils/foodUtils.js';

/** Items one worker tick will process before returning; the rest wait for the next tick. */
export const FOOD_SOURCE_SYNC_TICK_ITEM_LIMIT = 60;
/** Items processed at the same time inside one tick (OFF still paces itself). */
export const FOOD_SOURCE_SYNC_CONCURRENCY = 3;
/** Wall-clock budget for one tick so a stalled provider cannot hold the shared queue. */
export const FOOD_SOURCE_SYNC_TICK_DEADLINE_MS = 10_000;
/** Upper bound on a single provider fetch inside a tick. */
export const FOOD_SOURCE_SYNC_ITEM_TIMEOUT_MS = 8_000;

type SerializedJob = FoodSourceSyncJob;

function serializeJob(
  job: FoodSourceSyncJobRow,
  items: FoodSourceSyncJobItemRow[]
): SerializedJob {
  return {
    id: job.id,
    status: job.status,
    cancel_requested: Boolean(job.cancel_requested),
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
  servingsUpdated?: number;
  servingsAdded?: number;
  deferred?: false;
}

interface DeferredOutcome {
  deferred: true;
}

interface InterruptedOutcome {
  interrupted: true;
}

type ProcessItemResult = ItemOutcome | DeferredOutcome | InterruptedOutcome;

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

interface SyncFoodParams {
  userId: string;
  foodId: string;
  options: { update_diary_entries: boolean; sync_diary_photos: boolean };
  deadline: number;
  /** For a job item: false once another worker took the item over. */
  isClaimCurrent?: (client: PoolClient) => Promise<boolean>;
}

async function processSyncItem(
  job: {
    id: string;
    user_id: string;
    options: { update_diary_entries: boolean; sync_diary_photos: boolean };
  },
  item: FoodSourceSyncJobItemRow,
  deadline: number
): Promise<ProcessItemResult> {
  if (!item.provider_type) {
    return outcome('skipped', 'no_source');
  }
  return syncFoodFromSource({
    userId: job.user_id,
    foodId: item.food_id,
    options: job.options,
    deadline,
    isClaimCurrent: (client) =>
      foodSourceSyncRepository.isFoodSourceSyncItemClaimCurrent(client, item),
  });
}

/**
 * Refreshes one food from its provider and saves the result: the one path
 * behind both a bulk job item and the single-food "Refresh from source".
 */
async function syncFoodFromSource(
  params: SyncFoodParams
): Promise<ProcessItemResult> {
  const { userId, foodId, options, deadline, isClaimCurrent } = params;
  const food = await foodRepository.getFoodById(foodId, userId);
  if (!food || food.user_id !== userId) {
    return outcome('skipped', 'food_not_found');
  }

  const source = await resolveFoodProviderSource({
    credentialUserId: userId,
    dataUserId: userId,
    food: food as unknown as ExistingFoodForSync,
  });
  if (!source.ok) {
    return outcome('skipped', source.reason);
  }

  const prefs = await preferenceService
    .getUserPreferences(userId, userId)
    .catch(() => null);
  const language = prefs?.language || 'en';

  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) {
    // Leave the claimed item for the stale-claim sweep; the tick is done.
    return { interrupted: true };
  }
  const controller = new AbortController();
  let timedOut = false;
  let abortTimer: ReturnType<typeof setTimeout> | undefined;
  const fetchPromise = fetchRefreshedProviderFood({
    credentialUserId: userId,
    dataUserId: userId,
    providerType: source.providerType,
    externalId: source.externalId,
    providerId: source.providerId,
    language,
    signal: controller.signal,
  }) as Promise<ProviderFoodForSync | null>;
  // A provider that ignores the abort signal must not hold the tick past its
  // budget, so the race below settles even if the underlying request does not.
  void fetchPromise.catch(() => undefined);
  let refreshed: ProviderFoodForSync | null;
  try {
    refreshed = await Promise.race([
      fetchPromise,
      new Promise<never>((_, reject) => {
        abortTimer = setTimeout(
          () => {
            timedOut = true;
            controller.abort();
            reject(
              Object.assign(new Error('Provider refresh timed out.'), {
                name: 'TimeoutError',
              })
            );
          },
          Math.min(FOOD_SOURCE_SYNC_ITEM_TIMEOUT_MS, remainingMs)
        );
      }),
    ]);
  } catch (error) {
    if (timedOut || controller.signal.aborted) {
      log(
        'warn',
        `Food source sync: provider fetch timed out for food ${foodId}; leaving it for the stale-claim sweep.`
      );
      return { interrupted: true };
    }
    if (isRateLimitError(error)) {
      // Open Food Facts paces reads and asked us to wait; put the item back
      // for the next tick instead of counting it as a failure.
      return { deferred: true };
    }
    log(
      'warn',
      `Food source sync: provider fetch failed for food ${foodId}:`,
      error instanceof Error ? error.message : String(error)
    );
    return outcome('failed', 'provider_error');
  } finally {
    if (abortTimer) clearTimeout(abortTimer);
  }
  if (!refreshed) {
    return outcome('skipped', 'source_not_found');
  }

  // Plan and apply against the latest food/variant rows under row locks, so
  // edits made while the provider request was in flight are not clobbered.
  const locked = await foodSourceSyncRepository.withLockedFoodForSync(
    userId,
    foodId,
    async ({ client, food: currentFood, variants: currentVariants }) => {
      if (isClaimCurrent && !(await isClaimCurrent(client))) {
        return { kind: 'lost_claim' as const };
      }
      const foodForSync = currentFood as unknown as ExistingFoodForSync;
      if (
        !foodSourceLinkMatches(foodForSync, {
          providerType: source.providerType,
          externalId: source.externalId,
        })
      ) {
        return { kind: 'skip' as const, reason: 'source_changed' };
      }
      // Custom nutrients matched before this lock can be stale if the owner
      // deleted or renamed a definition while the job waited. The transaction
      // already holds FOR SHARE locks on these definitions, so rename/delete
      // cleanup runs after this commit; rebuild the matches from
      // provider_nutrients against the definitions visible here.
      const customNutrientDefinitions =
        await customNutrientService.getCustomNutrientDefinitions(
          userId,
          client
        );
      revalidateCustomNutrientMatches(
        [refreshed as unknown as FoodWithProviderNutrients],
        customNutrientDefinitions
      );
      const plan = planFoodRefresh({
        food: foodForSync,
        variants: currentVariants as unknown as ExistingVariantForSync[],
        providerFood: refreshed,
        providerType: source.providerType,
      });
      if (plan.action === 'skip') {
        return {
          kind: 'skip' as const,
          reason: plan.reason ?? 'missing_core_nutrition',
        };
      }
      const defaultVariant = currentVariants.find(
        (variant) => variant.is_default === true
      );
      await foodSourceSyncRepository.applyFoodSourceSyncPlanInTransaction(
        client,
        {
          foodId: foodId,
          defaultVariantId:
            typeof defaultVariant?.id === 'string' ? defaultVariant.id : '',
          foodUpdates: plan.foodUpdates,
          variantUpdates: plan.variantUpdates,
          variantInserts: plan.variantInserts,
          providerGrade:
            typeof refreshed.provider_nutriscore_grade === 'string'
              ? refreshed.provider_nutriscore_grade
              : null,
        }
      );
      // The diary snapshot uses the exact revision committed in this locked
      // transaction, not a later re-read of food and variants that could mix
      // two owner edits.
      const { foodUpdatedAt, variantUpdatedAt } =
        await foodSourceSyncRepository.getFoodRevisionInTransaction(
          client,
          foodId
        );
      const snapshotSource: PreloadedSnapshotSource = {
        food: {
          ...currentFood,
          ...plan.foodUpdates,
        } as unknown as PreloadedSnapshotSource['food'],
        variants: currentVariants.map((variant) => {
          const update = plan.variantUpdates.find(
            (candidate) => String(candidate.id) === String(variant.id)
          );
          return (update
            ? { ...variant, ...update.fields }
            : variant) as unknown as PreloadedSnapshotSource['variants'][number];
        }),
        ...(typeof foodUpdatedAt === 'string'
          ? { revision: { foodUpdatedAt, variantUpdatedAt } }
          : {}),
      };
      return { kind: 'plan' as const, plan, snapshotSource };
    }
  );
  if (!locked.found) {
    return outcome('skipped', 'food_not_found');
  }
  if (locked.result.kind === 'lost_claim') {
    return { interrupted: true };
  }
  if (locked.result.kind === 'skip') {
    return outcome('skipped', locked.result.reason);
  }
  const plan = locked.result.plan;
  const snapshotSource = locked.result.snapshotSource;
  if (plan.foodUpdates.images !== undefined) {
    // Mirror provider-hosted photos locally after the row commits, matching a
    // normal food update; it guards against overwriting a newer image value.
    trackBackgroundWork(
      foodRepository.localizeFoodImagesInBackground(
        foodId,
        plan.foodUpdates.images,
        userId
      )
    );
  }

  // The food is saved from here on. A failure in the follow-up steps is
  // reported as a warning on the saved result, not as a failed sync: callers
  // must not treat the food as unchanged when it was updated.
  const warnings = [...plan.warnings];

  // Own meal ingredient snapshots always follow the refreshed food; meal plans
  // and templates read the live food, and other people's meals are untouched.
  try {
    const mealSnapshots =
      await foodSourceSyncRepository.updateOwnMealFoodSnapshotsForFood(
        userId,
        foodId
      );
    if (mealSnapshots.skippedConversion > 0) {
      warnings.push('meal_serving_conversion');
    }
  } catch (error) {
    log(
      'error',
      `Food source sync: meal snapshots failed for food ${foodId}:`,
      error instanceof Error ? error.message : String(error)
    );
    warnings.push('meal_update_failed');
  }

  let diaryEntriesUpdated = 0;
  if (options.update_diary_entries) {
    try {
      const snapshot = await foodCoreService.updateFoodEntriesSnapshotWithCount(
        userId,
        foodId,
        '',
        options.sync_diary_photos,
        snapshotSource
      );
      diaryEntriesUpdated = snapshot.updatedEntries ?? 0;
      if (snapshot.superseded) warnings.push('diary_sync_superseded');
    } catch (error) {
      log(
        'error',
        `Food source sync: diary update failed for food ${foodId}:`,
        error instanceof Error ? error.message : String(error)
      );
      if (error instanceof FoodEntriesSnapshotUpdateError) {
        diaryEntriesUpdated = error.updatedEntries;
      }
      warnings.push('diary_update_failed');
    }
  }
  const detail = warnings.length > 0 ? { warnings } : null;
  return {
    ...outcome(
      plan.hasChanges ? 'updated' : 'unchanged',
      null,
      detail,
      diaryEntriesUpdated
    ),
    servingsUpdated: plan.variantUpdates.length,
    servingsAdded: plan.variantInserts.length,
  };
}

/**
 * The single-food "Refresh from source": runs the same sync as a bulk job item
 * for one food, right away, and reports what changed.
 */
export async function refreshFoodFromSourceNow(
  userId: string,
  foodId: string,
  options: { updateDiaryEntries: boolean; syncDiaryPhotos: boolean }
): Promise<FoodSourceRefreshResult> {
  const result = await syncFoodFromSource({
    userId,
    foodId,
    options: {
      update_diary_entries: options.updateDiaryEntries,
      sync_diary_photos: options.updateDiaryEntries && options.syncDiaryPhotos,
    },
    deadline: Date.now() + FOOD_SOURCE_SYNC_ITEM_TIMEOUT_MS,
  });
  if ('interrupted' in result) {
    throw Object.assign(new Error('The source took too long to answer.'), {
      status: 504,
    });
  }
  if (result.deferred) {
    throw Object.assign(
      new Error('The source asked to wait. Try again in a minute.'),
      { status: 429 }
    );
  }
  const detail = result.detail as { warnings?: string[] } | null;
  return {
    outcome: result.outcome,
    reason: result.reason,
    warnings: detail?.warnings ?? [],
    servings_updated: result.servingsUpdated ?? 0,
    servings_added: result.servingsAdded ?? 0,
    diary_entries_updated: result.diaryEntriesUpdated,
  };
}

async function processJob(
  job: {
    id: string;
    user_id: string;
    options: { update_diary_entries: boolean; sync_diary_photos: boolean };
  },
  budget: number,
  deadline: number
): Promise<{ processed: number; deferred: boolean; interrupted: boolean }> {
  let processed = 0;
  let stop = false;
  let deferred = false;
  let interrupted = false;
  let hasClaimError = false;
  let claimError: unknown;

  const worker = async () => {
    while (
      !stop &&
      !deferred &&
      !interrupted &&
      processed < budget &&
      Date.now() < deadline &&
      !isShuttingDown()
    ) {
      let item: FoodSourceSyncJobItemRow | null;
      try {
        item = await foodSourceSyncRepository.claimNextFoodSourceSyncItem(
          job.id
        );
      } catch (error) {
        // Do not reject the group before siblings finish their post-commit
        // writes; fail the job only after all workers settle.
        if (!hasClaimError) {
          hasClaimError = true;
          claimError = error;
        }
        stop = true;
        return;
      }
      if (!item) return;
      if (Date.now() >= deadline) {
        await foodSourceSyncRepository
          .deferFoodSourceSyncItem(item.id, item.claim_token)
          .catch(() => undefined);
        interrupted = true;
        stop = true;
        return;
      }
      try {
        const result = await processSyncItem(job, item, deadline);
        if ('interrupted' in result) {
          interrupted = true;
          stop = true;
          return;
        }
        if (result.deferred) {
          await foodSourceSyncRepository.deferFoodSourceSyncItem(
            item.id,
            item.claim_token
          );
          deferred = true;
          stop = true;
          return;
        }
        await foodSourceSyncRepository.completeFoodSourceSyncItem(
          item.id,
          item.claim_token,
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
        const diaryEntriesUpdated =
          error instanceof FoodEntriesSnapshotUpdateError
            ? error.updatedEntries
            : 0;
        await foodSourceSyncRepository
          .completeFoodSourceSyncItem(
            item.id,
            item.claim_token,
            'failed',
            'update_failed',
            null,
            diaryEntriesUpdated
          )
          .catch(() => undefined);
      }
      processed += 1;
    }
  };

  const workerCount = Math.min(FOOD_SOURCE_SYNC_CONCURRENCY, budget);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (hasClaimError) throw claimError;
  return { processed, deferred, interrupted };
}

/**
 * One scheduler tick: sweep stale work, then claim jobs with pending items and
 * process up to `maxItems` of them. Deferred Open Food Facts items wait for a
 * later tick and do not stop other jobs from getting a turn.
 */
export async function runFoodSourceSyncTick(
  options: { maxItems?: number; deadlineMs?: number } = {}
): Promise<{ processed: number }> {
  const maxItems = options.maxItems ?? FOOD_SOURCE_SYNC_TICK_ITEM_LIMIT;
  const deadline =
    Date.now() + (options.deadlineMs ?? FOOD_SOURCE_SYNC_TICK_DEADLINE_MS);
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
  const deferredJobIds = new Set<string>();
  while (
    totalProcessed < maxItems &&
    Date.now() < deadline &&
    !isShuttingDown()
  ) {
    const jobId = await foodSourceSyncRepository.claimNextFoodSourceSyncJob({
      excludeJobIds: [...deferredJobIds],
    });
    if (!jobId) break;
    const job =
      await foodSourceSyncRepository.getFoodSourceSyncJobForWorker(jobId);
    if (!job) break;
    try {
      const result = await processJob(job, maxItems - totalProcessed, deadline);
      totalProcessed += result.processed;
      await foodSourceSyncRepository.refreshFoodSourceSyncJobProgress(jobId);
      if (result.interrupted) break;
      if (result.deferred) {
        // Progress refresh bumped updated_at, so this job waits for a later
        // tick while other jobs can run in the rest of this tick.
        deferredJobIds.add(jobId);
        continue;
      }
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
  refreshFoodFromSourceNow,
};
