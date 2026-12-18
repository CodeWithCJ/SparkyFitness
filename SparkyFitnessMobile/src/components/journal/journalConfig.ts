import type { TFunction } from 'i18next';
import { getAppLocale } from '../../localization';
import {
  DEFAULT_JOURNAL_CATEGORY,
  JOURNAL_CATEGORIES as SHARED_JOURNAL_CATEGORIES,
  isJournalStandardCategory,
  type JournalCategory,
  type JournalStandardCategory,
} from '@workspace/shared';

export const JOURNAL_CATEGORIES_ORDER: readonly JournalStandardCategory[] =
  SHARED_JOURNAL_CATEGORIES;

const STANDARD_CATEGORY_FALLBACKS: Record<JournalStandardCategory, string> = {
  reflection: 'Daily Reflection',
  fitness: 'Fitness Journey',
  nutrition: 'Nutrition',
  wellness: 'Mental Wellness',
  general: 'General Notes',
};

export function journalCategoryLabel(
  t: TFunction,
  category: JournalCategory
): string {
  if (!isJournalStandardCategory(category)) return category;
  switch (category) {
    case 'reflection':
      return t('journal.categories.reflection', {
        defaultValue: 'Daily Reflection',
      });
    case 'fitness':
      return t('journal.categories.fitness', {
        defaultValue: 'Fitness Journey',
      });
    case 'nutrition':
      return t('journal.categories.nutrition', { defaultValue: 'Nutrition' });
    case 'wellness':
      return t('journal.categories.wellness', {
        defaultValue: 'Mental Wellness',
      });
    case 'general':
      return t('journal.categories.general', {
        defaultValue: 'General Notes',
      });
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
    const label = journalCategoryLabel(t, key);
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

export function journalDefaultPrompts(t: TFunction): string[] {
  return [
    t('journal.prompts.whatWentWell', {
      defaultValue: 'What went well today?',
    }),
    t('journal.prompts.grateful', {
      defaultValue: 'What am I grateful for today?',
    }),
    t('journal.prompts.fitnessProgress', {
      defaultValue: 'How did I feel about my fitness progress?',
    }),
    t('journal.prompts.challenged', {
      defaultValue: 'What challenged me today?',
    }),
    t('journal.prompts.better', {
      defaultValue: 'What could I have done better?',
    }),
    t('journal.prompts.goals', {
      defaultValue: 'Did I achieve my health goals today?',
    }),
    t('journal.prompts.improveTomorrow', {
      defaultValue: 'What is one thing I want to improve tomorrow?',
    }),
  ];
}

export function effectiveJournalPrompts(
  t: TFunction,
  stored: string[] | null | undefined
): string[] {
  return stored == null ? journalDefaultPrompts(t) : stored;
}

export type JournalStarterKey = 'gratitude' | 'dayPlan';

export interface JournalStarter {
  key: JournalStarterKey;
  nameFallback: string;
  hintFallback: string;
  content: string;
}

export const JOURNAL_STARTERS: readonly JournalStarter[] = [
  {
    key: 'gratitude',
    nameFallback: 'Gratitude list',
    hintFallback: 'Three good things',
    content: "## Three things I'm grateful for\n\n1. \n2. \n3. ",
  },
  {
    key: 'dayPlan',
    nameFallback: 'Plan for the day',
    hintFallback: 'A simple checklist',
    content: "## Today's plan\n\n- [ ] \n- [ ] \n- [ ] ",
  },
];

export function journalStarterCopy(
  t: TFunction,
  starter: JournalStarter
): { name: string; hint: string } {
  switch (starter.key) {
    case 'gratitude':
      return {
        name: t('journal.starters.gratitude.name', {
          defaultValue: 'Gratitude list',
        }),
        hint: t('journal.starters.gratitude.hint', {
          defaultValue: 'Three good things',
        }),
      };
    case 'dayPlan':
      return {
        name: t('journal.starters.dayPlan.name', {
          defaultValue: 'Plan for the day',
        }),
        hint: t('journal.starters.dayPlan.hint', {
          defaultValue: 'A simple checklist',
        }),
      };
  }
}

export function dayToDate(day: string): Date {
  return new Date(`${day}T12:00:00`);
}

export function todayDayString(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function addDaysToDay(day: string, count: number): string {
  const date = dayToDate(day);
  date.setDate(date.getDate() + count);
  return todayDayString(date);
}

export function monthLabel(day: string): string {
  return dayToDate(day).toLocaleDateString(getAppLocale(), {
    month: 'long',
    year: 'numeric',
  });
}

export function longDateLabel(day: string): string {
  return dayToDate(day).toLocaleDateString(getAppLocale(), {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export function weekdayLabel(day: string): string {
  return dayToDate(day).toLocaleDateString(getAppLocale(), {
    weekday: 'short',
  });
}

export function formatTime12(time: string): string {
  const [hourText, minuteText] = time.split(':');
  const hour = Number(hourText);
  if (!Number.isFinite(hour) || minuteText === undefined) return time;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:${minuteText} ${suffix}`;
}

export function isValidDayString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = dayToDate(value);
  return !Number.isNaN(date.getTime()) && todayDayString(date) === value;
}

export function isValidTimeString(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
