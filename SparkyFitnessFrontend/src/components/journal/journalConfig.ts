import type { TFunction } from 'i18next';
import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  Dumbbell,
  Heart,
  HeartPulse,
  ListChecks,
  NotebookPen,
  Salad,
} from 'lucide-react';
import {
  DEFAULT_JOURNAL_CATEGORY,
  JOURNAL_CATEGORIES as SHARED_JOURNAL_CATEGORIES,
  isJournalStandardCategory,
  type JournalCategory,
  type JournalStandardCategory,
} from '@workspace/shared';

export const JOURNAL_CATEGORIES_ORDER: readonly JournalStandardCategory[] =
  SHARED_JOURNAL_CATEGORIES;

export interface JournalCategoryMeta {
  icon: LucideIcon;
}

export const JOURNAL_CATEGORY_META: Record<
  JournalStandardCategory,
  JournalCategoryMeta
> = {
  reflection: { icon: BookOpen },
  fitness: { icon: Dumbbell },
  nutrition: { icon: Salad },
  wellness: { icon: HeartPulse },
  general: { icon: NotebookPen },
};

const STANDARD_CATEGORY_FALLBACKS: Record<JournalStandardCategory, string> = {
  reflection: 'Daily Reflection',
  fitness: 'Fitness Journey',
  nutrition: 'Nutrition',
  wellness: 'Mental Wellness',
  general: 'General Notes',
};

/** Meta for any entry type; custom types share the neutral general style. */
export function journalCategoryMeta(
  category: JournalCategory
): JournalCategoryMeta {
  return isJournalStandardCategory(category)
    ? JOURNAL_CATEGORY_META[category]
    : JOURNAL_CATEGORY_META.general;
}

export function journalCategoryLabel(
  t: TFunction,
  category: JournalCategory
): string {
  if (!isJournalStandardCategory(category)) return category;
  switch (category) {
    case 'reflection':
      return t(
        'journal.categories.reflection',
        STANDARD_CATEGORY_FALLBACKS.reflection
      );
    case 'fitness':
      return t(
        'journal.categories.fitness',
        STANDARD_CATEGORY_FALLBACKS.fitness
      );
    case 'nutrition':
      return t(
        'journal.categories.nutrition',
        STANDARD_CATEGORY_FALLBACKS.nutrition
      );
    case 'wellness':
      return t(
        'journal.categories.wellness',
        STANDARD_CATEGORY_FALLBACKS.wellness
      );
    case 'general':
      return t(
        'journal.categories.general',
        STANDARD_CATEGORY_FALLBACKS.general
      );
  }
}

/** Maps a typed standard label or key back to its standard key; anything else stays custom. */
export function resolveJournalCategoryInput(
  value: string,
  t: TFunction
): JournalCategory {
  const trimmed = value.trim();
  if (!trimmed) return DEFAULT_JOURNAL_CATEGORY;
  const lower = trimmed.toLowerCase();
  for (const key of JOURNAL_CATEGORIES_ORDER) {
    const label = t(
      `journal.categories.${key}`,
      STANDARD_CATEGORY_FALLBACKS[key]
    );
    if (
      lower === key ||
      lower === label.toLowerCase() ||
      lower === STANDARD_CATEGORY_FALLBACKS[key].toLowerCase()
    ) {
      return key;
    }
  }
  return trimmed;
}

/** A calendar day string (YYYY-MM-DD) as a local-noon Date, without TZ drift. */
export function dayToDate(day: string): Date {
  return new Date(`${day}T12:00:00`);
}

export function todayDayString(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export interface JournalPrompt {
  key: string;
  fallback: string;
}

export const JOURNAL_PROMPTS: readonly JournalPrompt[] = [
  {
    key: 'journal.prompts.whatWentWell',
    fallback: 'What went well today?',
  },
  {
    key: 'journal.prompts.grateful',
    fallback: 'What am I grateful for today?',
  },
  {
    key: 'journal.prompts.fitnessProgress',
    fallback: 'How did I feel about my fitness progress?',
  },
  {
    key: 'journal.prompts.challenged',
    fallback: 'What challenged me today?',
  },
  {
    key: 'journal.prompts.better',
    fallback: 'What could I have done better?',
  },
  {
    key: 'journal.prompts.goals',
    fallback: 'Did I achieve my health goals today?',
  },
  {
    key: 'journal.prompts.improveTomorrow',
    fallback: 'What is one thing I want to improve tomorrow?',
  },
];

export function defaultJournalPrompts(t: TFunction): string[] {
  return JOURNAL_PROMPTS.map((prompt) => t(prompt.key, prompt.fallback));
}

/** The prompts to offer: stored custom list, or the localized defaults for null. */
export function effectiveJournalPrompts(
  t: TFunction,
  stored: string[] | null | undefined
): string[] {
  return stored == null ? defaultJournalPrompts(t) : stored;
}

export interface JournalStarter {
  nameKey: string;
  nameFallback: string;
  hintKey: string;
  hintFallback: string;
  content: string;
  icon: LucideIcon;
}

export const JOURNAL_STARTERS: readonly JournalStarter[] = [
  {
    nameKey: 'journal.starters.gratitude.name',
    nameFallback: 'Gratitude list',
    hintKey: 'journal.starters.gratitude.hint',
    hintFallback: 'Three good things',
    content: "## Three things I'm grateful for\n\n1. \n2. \n3. ",
    icon: Heart,
  },
  {
    nameKey: 'journal.starters.dayPlan.name',
    nameFallback: 'Plan for the day',
    hintKey: 'journal.starters.dayPlan.hint',
    hintFallback: 'A simple checklist',
    content: "## Today's plan\n\n- [ ] \n- [ ] \n- [ ] ",
    icon: ListChecks,
  },
];
