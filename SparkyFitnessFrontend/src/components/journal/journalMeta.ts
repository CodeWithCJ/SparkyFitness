import type { JournalCategory } from '@workspace/shared';

export const JOURNAL_CATEGORY_FALLBACKS: Record<JournalCategory, string> = {
  general: 'General',
  diet: 'Diet',
  weight: 'Weight',
  exercise: 'Exercise',
};

/** Composer order: General first, then the specific categories. */
export const JOURNAL_COMPOSER_CATEGORIES: readonly JournalCategory[] = [
  'general',
  'diet',
  'weight',
  'exercise',
];

export const JOURNAL_CATEGORY_BADGE_CLASSES: Record<JournalCategory, string> = {
  general:
    'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
  diet: 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  weight:
    'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-700 dark:bg-sky-950 dark:text-sky-300',
  exercise:
    'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300',
};

export function journalCategoryPillClass(selected: boolean): string {
  return selected
    ? 'border-primary bg-primary text-primary-foreground'
    : 'border-input bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground';
}
