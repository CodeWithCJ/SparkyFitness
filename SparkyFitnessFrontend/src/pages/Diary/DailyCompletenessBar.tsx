import { useTranslation } from 'react-i18next';
import {
  Check,
  Circle,
  CircleDot,
  Loader2,
  Minus,
  CircleSlash,
} from 'lucide-react';
import {
  COMPLETENESS_CATEGORIES,
  type CompletenessCategory,
  type CompletenessStatus,
  type DailyCompletenessCategoryState,
} from '@workspace/shared';
import {
  useClearDailyCompletenessMutation,
  useDailyCompleteness,
  useSetDailyCompletenessMutation,
} from '@/hooks/useDailyCompleteness';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { cn } from '@/lib/utils';

interface DailyCompletenessBarProps {
  /** Diary day to show and change (YYYY-MM-DD). */
  date: string;
  className?: string;
}

const CATEGORY_FALLBACKS: Record<CompletenessCategory, string> = {
  food: 'Food',
  drinks: 'Drinks',
  medication: 'Medication',
  supplements: 'Supplements',
};

const STATUS_FALLBACKS: Record<CompletenessStatus, string> = {
  complete: 'Complete',
  complete_none: 'None today',
  partial: 'Partial',
};

/**
 * Clicking a pill advances its stored state in one click:
 * unconfirmed → complete → none today → partial → unconfirmed (clear override).
 * An unconfirmed pill shows whether entries exist for that category.
 */
const NEXT_STATUS: Record<
  'unconfirmed' | CompletenessStatus,
  CompletenessStatus | null
> = {
  unconfirmed: 'complete',
  complete: 'complete_none',
  complete_none: 'partial',
  partial: null,
};

function pillVisual(
  explicitStatus: CompletenessStatus | null,
  derivedHasEntries: boolean
): {
  className: string;
  icon: typeof Check;
  statusKey: string;
  statusFallback: string;
} {
  if (explicitStatus === 'complete') {
    return {
      className:
        'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      icon: Check,
      statusKey: 'diary.completeness.statuses.complete',
      statusFallback: STATUS_FALLBACKS.complete,
    };
  }
  if (explicitStatus === 'complete_none') {
    return {
      className: 'border-muted-foreground/30 bg-muted/60 text-muted-foreground',
      icon: Minus,
      statusKey: 'diary.completeness.statuses.completeNone',
      statusFallback: STATUS_FALLBACKS.complete_none,
    };
  }
  if (explicitStatus === 'partial') {
    return {
      className:
        'border-amber-500/60 bg-amber-500/10 text-amber-800 dark:text-amber-300',
      icon: CircleSlash,
      statusKey: 'diary.completeness.statuses.partial',
      statusFallback: STATUS_FALLBACKS.partial,
    };
  }
  if (derivedHasEntries) {
    return {
      className: 'border-primary/40 bg-primary/5 text-foreground',
      icon: CircleDot,
      statusKey: 'diary.completeness.unconfirmedLogged',
      statusFallback: 'Unconfirmed — entries logged',
    };
  }
  return {
    className:
      'border-dashed border-muted-foreground/40 bg-transparent text-muted-foreground',
    icon: Circle,
    statusKey: 'diary.completeness.unconfirmedEmpty',
    statusFallback: 'Unconfirmed — nothing logged',
  };
}

const DailyCompletenessBar = ({
  date,
  className,
}: DailyCompletenessBarProps) => {
  const { t } = useTranslation();
  const { hasWritePermission } = useActiveUser();
  const canWrite = hasWritePermission('diary');
  const { data, isLoading } = useDailyCompleteness(date);
  const setMutation = useSetDailyCompletenessMutation();
  const clearMutation = useClearDailyCompletenessMutation();

  const stateByCategory = new Map<
    CompletenessCategory,
    DailyCompletenessCategoryState
  >((data ?? []).map((state) => [state.category, state]));

  const pendingCategory: CompletenessCategory | null = setMutation.isPending
    ? (setMutation.variables?.category ?? null)
    : clearMutation.isPending
      ? (clearMutation.variables?.category ?? null)
      : null;

  const handleAdvance = (category: CompletenessCategory) => {
    if (!canWrite || isLoading || pendingCategory === category) return;
    const current = stateByCategory.get(category);
    const explicitStatus = current?.explicitStatus ?? null;
    const next =
      explicitStatus === null
        ? NEXT_STATUS.unconfirmed
        : NEXT_STATUS[explicitStatus];
    if (next === null) {
      clearMutation.mutate({ entryDate: date, category });
    } else {
      setMutation.mutate({ entryDate: date, category, status: next });
    }
  };

  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-xl border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between',
        className
      )}
      data-testid="daily-completeness-bar"
    >
      <span className="text-sm font-medium text-muted-foreground">
        {t('diary.completeness.title', 'Day completeness')}
      </span>
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label={t('diary.completeness.title', 'Day completeness')}
      >
        {COMPLETENESS_CATEGORIES.map((category) => {
          const state = stateByCategory.get(category);
          const explicitStatus = state?.explicitStatus ?? null;
          const derivedHasEntries = state?.derivedHasEntries ?? false;
          const visual = pillVisual(explicitStatus, derivedHasEntries);
          const Icon = visual.icon;
          const categoryLabel = t(
            `diary.completeness.categories.${category}`,
            CATEGORY_FALLBACKS[category]
          );
          const currentLabel = t(visual.statusKey, visual.statusFallback);
          const next =
            explicitStatus === null
              ? NEXT_STATUS.unconfirmed
              : NEXT_STATUS[explicitStatus];
          const nextLabel =
            next === null
              ? t('diary.completeness.clear', 'Clear')
              : t(
                  `diary.completeness.statuses.${next === 'complete_none' ? 'completeNone' : next}`,
                  STATUS_FALLBACKS[next]
                );
          const isPending = pendingCategory === category;
          return (
            <button
              key={category}
              type="button"
              data-testid={`completeness-pill-${category}`}
              data-status={
                explicitStatus ??
                (derivedHasEntries ? 'unconfirmed-logged' : 'unconfirmed-empty')
              }
              disabled={!canWrite || isLoading || isPending}
              onClick={() => handleAdvance(category)}
              aria-label={
                canWrite
                  ? t('diary.completeness.pillAria', {
                      category: categoryLabel,
                      current: currentLabel,
                      next: nextLabel,
                      defaultValue: `${categoryLabel}: ${currentLabel}. Click to set ${nextLabel}.`,
                    })
                  : `${categoryLabel}: ${currentLabel}`
              }
              title={`${categoryLabel}: ${currentLabel}`}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-60',
                visual.className
              )}
            >
              {isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{categoryLabel}</span>
              {explicitStatus === 'complete_none' && (
                <span className="text-[10px] opacity-80">
                  {t('diary.completeness.shortNone', 'None')}
                </span>
              )}
              {explicitStatus === 'partial' && (
                <span className="text-[10px] opacity-80">
                  {t('diary.completeness.shortPartial', 'Partial')}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default DailyCompletenessBar;
