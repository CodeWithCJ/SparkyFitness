import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MinusCircle,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import {
  FOOD_SOURCE_SYNC_MAX_FOODS,
  foodSourceSyncReasonLabels,
  type FoodSourceSyncItem,
  type FoodSourceSyncJob,
} from '@workspace/shared';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import type { Food } from '@/types/food';
import {
  useActiveFoodSourceSyncQuery,
  useCancelFoodSourceSyncMutation,
  useFoodSourceSyncJobQuery,
  useInvalidateOnSyncFinished,
  useStartFoodSourceSyncMutation,
} from '@/hooks/Foods/useFoodSourceSync';

interface BulkFoodSyncDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  foods: Food[];
  onStarted?: (foodIds: string[]) => void;
}

function isActiveStatus(status: string | undefined): boolean {
  return status === 'queued' || status === 'running';
}

function warningList(detail: unknown): string[] {
  if (!detail || typeof detail !== 'object') return [];
  const warnings = (detail as { warnings?: unknown }).warnings;
  return Array.isArray(warnings)
    ? warnings.filter(
        (warning): warning is string => typeof warning === 'string'
      )
    : [];
}

const BulkFoodSyncDialog: React.FC<BulkFoodSyncDialogProps> = ({
  isOpen,
  onOpenChange,
  foods,
  onStarted,
}) => {
  const { t } = useTranslation();
  const [updateDiaryEntries, setUpdateDiaryEntries] = useState(false);
  const [syncDiaryPhotos, setSyncDiaryPhotos] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [retryTargets, setRetryTargets] = useState<Array<{
    id: string;
    name: string;
  }> | null>(null);

  const activeQuery = useActiveFoodSourceSyncQuery(true);
  const activeJobId = activeQuery.data?.job?.id ?? null;
  // Retain a discovered job ID in state so a later /active refetch returning
  // null cannot disable polling before the terminal status is observed. Adopt
  // it only when no job is tracked, so a locally started job's terminal status
  // is handled before switching to another job found through /active.
  if (activeJobId && jobId === null) {
    setJobId(activeJobId);
  }
  // Keep tracking an active job even when the dialog is closed so completion
  // still invalidates cached food/diary data.
  const jobPollId = jobId ?? activeJobId;
  const jobQuery = useFoodSourceSyncJobQuery(jobPollId);
  const startMutation = useStartFoodSourceSyncMutation();
  const cancelMutation = useCancelFoodSourceSyncMutation();

  const job: FoodSourceSyncJob | undefined =
    jobQuery.data?.job ?? activeQuery.data?.job ?? undefined;
  const jobStatus = job?.status;

  // A finished job stays on screen while the dialog is open, but closing it or
  // letting it finish while closed drops the terminal job so the next open
  // shows the fresh selection. Active jobs keep polling while closed.
  const wasOpenRef = useRef(isOpen);
  const refetchActiveJob = activeQuery.refetch;
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (isOpen && !wasOpen) {
      void refetchActiveJob();
    }
  }, [isOpen, refetchActiveJob]);

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      if (jobStatus && !isActiveStatus(jobStatus)) {
        setJobId(null);
      }
      setRetryTargets(null);
      setStartError(null);
      setUpdateDiaryEntries(false);
      setSyncDiaryPhotos(false);
    }
    onOpenChange(open);
  };

  const handleFinished = React.useCallback(() => {
    if (!isOpen) {
      setJobId(null);
    }
  }, [isOpen]);

  useInvalidateOnSyncFinished(jobPollId, job?.status, handleFinished);

  const syncableFoods = useMemo(
    () =>
      foods.filter(
        (food) =>
          Boolean(food.provider_type) && Boolean(food.provider_external_id)
      ),
    [foods]
  );

  const startTargets = useMemo(
    () =>
      retryTargets ??
      syncableFoods.map((food) => ({ id: food.id, name: food.name })),
    [retryTargets, syncableFoods]
  );
  const syncLimitExceeded = startTargets.length > FOOD_SOURCE_SYNC_MAX_FOODS;

  const handleStart = async () => {
    setStartError(null);
    if (startTargets.length === 0 || syncLimitExceeded) return;
    try {
      const submittedIds = startTargets.map((target) => target.id);
      const result = await startMutation.mutateAsync({
        foodIds: submittedIds,
        updateDiaryEntries,
        syncDiaryPhotos: updateDiaryEntries && syncDiaryPhotos,
      });
      setRetryTargets(null);
      setJobId(result.job.id);
      onStarted?.(
        result.already_active
          ? result.job.items.map((item) => item.food_id)
          : submittedIds
      );
    } catch (error) {
      setStartError(
        error instanceof Error
          ? error.message
          : t('foodSourceSync.startFailed', 'Could not start the sync.')
      );
    }
  };

  const handleCancel = async () => {
    if (!job) return;
    try {
      await cancelMutation.mutateAsync(job.id);
    } catch (error) {
      setStartError(
        error instanceof Error
          ? error.message
          : t('foodSourceSync.cancelFailed', 'Could not cancel the sync.')
      );
    }
  };

  const reasonLabel = (reason: string | null): string => {
    if (!reason) return '';
    return t(
      `foodSourceSync.reasons.${reason}`,
      foodSourceSyncReasonLabels[reason] ?? reason
    );
  };

  const hasJob = Boolean(job);
  const cancelRequested = Boolean(job?.cancel_requested);
  const jobActive = isActiveStatus(job?.status);
  const progressPercent =
    job && job.total_items > 0
      ? Math.min(100, Math.round((job.processed_items / job.total_items) * 100))
      : 0;
  const finishedJob = Boolean(job) && !jobActive;

  const renderItemStatus = (item: FoodSourceSyncItem) => {
    if (item.status === 'pending' || item.status === 'processing') {
      return (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {item.status === 'processing'
            ? t('foodSourceSync.itemProcessing', 'Refreshing…')
            : t('foodSourceSync.itemPending', 'Waiting')}
        </span>
      );
    }
    if (item.status === 'cancelled') {
      return (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <MinusCircle className="h-3.5 w-3.5" />
          {t('foodSourceSync.cancelled', 'Cancelled')}
        </span>
      );
    }
    switch (item.outcome) {
      case 'updated':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {t('foodSourceSync.updated', 'Updated')}
          </span>
        );
      case 'unchanged':
        return (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MinusCircle className="h-3.5 w-3.5" />
            {t('foodSourceSync.unchanged', 'No changes')}
          </span>
        );
      case 'skipped':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" />
            {t('foodSourceSync.skipped', 'Skipped')}
            {item.reason ? `: ${reasonLabel(item.reason)}` : ''}
          </span>
        );
      case 'failed':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-destructive">
            <XCircle className="h-3.5 w-3.5" />
            {t('foodSourceSync.failed', 'Failed')}
            {item.reason ? `: ${reasonLabel(item.reason)}` : ''}
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <>
      {!isOpen && jobActive && (
        <Button
          type="button"
          variant="outline"
          onClick={() => handleOpenChange(true)}
          className="fixed bottom-24 right-4 z-40 rounded-full shadow-lg"
        >
          <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          {t('foodSourceSync.inProgress', 'Sync in progress')}
        </Button>
      )}
      <Dialog open={isOpen} onOpenChange={handleOpenChange}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RefreshCw className="h-5 w-5 text-primary" />
              {t('foodSourceSync.title', 'Sync from source')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'foodSourceSync.description',
                'Refresh the selected foods from the provider they came from. Names, brands and nutrition are updated to match the provider. Your default serving and unit stay the same; provider values are rescaled to match. Photos are only added when a food has none.'
              )}
            </DialogDescription>
          </DialogHeader>

          {!hasJob && (
            <div className="space-y-4">
              <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                {syncLimitExceeded ? (
                  <p className="font-medium text-destructive">
                    {t('foodSourceSync.tooManySelected', {
                      defaultValue:
                        'Select at most {{max}} foods to sync at once. {{selected}} are selected.',
                      max: FOOD_SOURCE_SYNC_MAX_FOODS,
                      selected: startTargets.length,
                    })}
                  </p>
                ) : (
                  <p className="font-medium">
                    {t('foodSourceSync.selectedFoods', {
                      defaultValue: '{{count}} selected foods will be synced',
                      count: startTargets.length,
                    })}
                  </p>
                )}
                {syncLimitExceeded ? null : startTargets.length > 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground line-clamp-2">
                    {startTargets
                      .slice(0, 3)
                      .map((target) => target.name)
                      .join(', ')}
                    {startTargets.length > 3
                      ? ` +${startTargets.length - 3}`
                      : ''}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                    {t(
                      'foodSourceSync.noEligibleFoods',
                      'None of the selected foods has a linked source. Select foods imported from a provider.'
                    )}
                  </p>
                )}
              </div>

              <div className="space-y-3 rounded-lg border p-3">
                <p className="text-sm font-medium">
                  {t('foodSourceSync.optionsTitle', 'Also update')}
                </p>
                <div className="flex items-start gap-2.5">
                  <Checkbox
                    id="food-source-sync-diary"
                    checked={updateDiaryEntries}
                    onCheckedChange={(checked) => {
                      const next = checked === true;
                      setUpdateDiaryEntries(next);
                      if (!next) setSyncDiaryPhotos(false);
                    }}
                  />
                  <div className="space-y-0.5">
                    <Label htmlFor="food-source-sync-diary" className="text-sm">
                      {t(
                        'foodSourceSync.updateDiaryEntries',
                        'Update past diary entries'
                      )}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {t(
                        'foodSourceSync.updateDiaryEntriesHint',
                        'Rewrite logged diary entries for these foods with the refreshed name, brand and nutrition. Off by default.'
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 pl-0.5">
                  <Checkbox
                    id="food-source-sync-diary-photos"
                    checked={syncDiaryPhotos}
                    disabled={!updateDiaryEntries}
                    onCheckedChange={(checked) =>
                      setSyncDiaryPhotos(checked === true)
                    }
                  />
                  <div className="space-y-0.5">
                    <Label
                      htmlFor="food-source-sync-diary-photos"
                      className={`text-sm ${!updateDiaryEntries ? 'text-muted-foreground' : ''}`}
                    >
                      {t(
                        'foodSourceSync.syncDiaryPhotos',
                        'Also replace diary entry photos'
                      )}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {t(
                        'foodSourceSync.syncDiaryPhotosHint',
                        'Also force each food’s current photos onto those entries, replacing photos set in the diary. Off by default.'
                      )}
                    </p>
                  </div>
                </div>
                <p className="border-t pt-3 text-xs text-muted-foreground">
                  {t(
                    'foodSourceSync.mealsNote',
                    'Your own meals that use these foods always show the refreshed nutrition. Meal plans, templates, other people’s meals and diary entries are not changed unless you opt in above.'
                  )}
                </p>
              </div>

              {startError && (
                <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {startError}
                </p>
              )}
            </div>
          )}

          {hasJob && job && (
            <div className="space-y-4">
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    {jobActive
                      ? t('foodSourceSync.inProgress', 'Sync in progress')
                      : job.status === 'cancelled'
                        ? t('foodSourceSync.cancelledTitle', 'Sync cancelled')
                        : job.status === 'failed'
                          ? t('foodSourceSync.failedTitle', 'Sync failed')
                          : t('foodSourceSync.completedTitle', 'Sync complete')}
                  </p>
                  <Badge variant="secondary" className="text-xs">
                    {t('foodSourceSync.progressCount', {
                      defaultValue: '{{processed}} of {{total}} foods',
                      processed: job.processed_items,
                      total: job.total_items,
                    })}
                  </Badge>
                </div>
                <Progress value={progressPercent} />
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-400">
                    {t('foodSourceSync.updatedCount', {
                      defaultValue: '{{count}} updated',
                      count: job.updated_items,
                    })}
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground">
                    {t('foodSourceSync.unchangedCount', {
                      defaultValue: '{{count}} unchanged',
                      count: job.unchanged_items,
                    })}
                  </span>
                  <span className="rounded-full bg-amber-500/10 px-2 py-0.5 font-medium text-amber-700 dark:text-amber-400">
                    {t('foodSourceSync.skippedCount', {
                      defaultValue: '{{count}} skipped',
                      count: job.skipped_items,
                    })}
                  </span>
                  <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive">
                    {t('foodSourceSync.failedCount', {
                      defaultValue: '{{count}} failed',
                      count: job.failed_items,
                    })}
                  </span>
                </div>
                {job.error && (
                  <p className="text-xs text-destructive">{job.error}</p>
                )}
              </div>

              <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border p-2">
                {job.items.map((item) => {
                  const warnings = warningList(item.detail);
                  return (
                    <div
                      key={item.food_id}
                      className="rounded-md px-2 py-1.5 hover:bg-muted/50"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="truncate text-sm font-medium">
                          {item.food_name}
                        </span>
                        {renderItemStatus(item)}
                      </div>
                      {(item.diary_entries_updated > 0 ||
                        warnings.length > 0) && (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {item.diary_entries_updated > 0 &&
                            t('foodSourceSync.diaryEntriesUpdated', {
                              defaultValue: '{{count}} diary entries updated',
                              count: item.diary_entries_updated,
                            })}
                          {item.diary_entries_updated > 0 &&
                            warnings.length > 0 &&
                            ' · '}
                          {warnings
                            .map((warning) =>
                              t(
                                `foodSourceSync.warnings.${warning}`,
                                t(
                                  'foodSourceSync.warnings.no_unit_conversion',
                                  'Some servings could not be converted and were left unchanged.'
                                )
                              )
                            )
                            .join(' ')}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {finishedJob &&
                job.options.update_diary_entries &&
                job.status === 'done' &&
                !job.items.some((item) =>
                  warningList(item.detail).includes('diary_sync_superseded')
                ) && (
                  <p className="text-xs text-muted-foreground">
                    {job.options.sync_diary_photos
                      ? t(
                          'foodSourceSync.finishedNoteWithPhotos',
                          'Diary entries and diary photos were updated for the foods you chose.'
                        )
                      : t(
                          'foodSourceSync.finishedNote',
                          'Diary entries were updated for the foods you chose.'
                        )}
                  </p>
                )}
            </div>
          )}

          {hasJob && jobActive && startError && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {startError}
            </p>
          )}

          <DialogFooter className="gap-2 sm:gap-2">
            {hasJob && jobActive && (
              <Button
                variant="outline"
                onClick={() => void handleCancel()}
                disabled={cancelMutation.isPending || cancelRequested}
              >
                {cancelMutation.isPending || cancelRequested
                  ? t('foodSourceSync.cancelling', 'Cancelling…')
                  : t('foodSourceSync.cancelSync', 'Cancel sync')}
              </Button>
            )}
            {hasJob && finishedJob && (
              <Button
                variant="outline"
                onClick={() => {
                  if (job) {
                    setRetryTargets(
                      job.items.map((item) => ({
                        id: item.food_id,
                        name: item.food_name,
                      }))
                    );
                  }
                  setJobId(null);
                  setStartError(null);
                  activeQuery.refetch();
                }}
              >
                {t('foodSourceSync.syncAgain', 'Sync again')}
              </Button>
            )}
            {!hasJob && (
              <Button
                onClick={() => void handleStart()}
                disabled={
                  startTargets.length === 0 ||
                  syncLimitExceeded ||
                  startMutation.isPending
                }
              >
                {startMutation.isPending && (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                )}
                {t('foodSourceSync.startSync', 'Start sync')}
              </Button>
            )}
            <Button variant="ghost" onClick={() => handleOpenChange(false)}>
              {t('common.close', 'Close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default BulkFoodSyncDialog;
