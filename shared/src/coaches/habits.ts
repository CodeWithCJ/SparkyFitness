import { FEATURE_CUSTOM_CATEGORIES } from '../features/optionalFeatures.ts';

/** Synced data of a feature (cycle, GLP-1 check-ins) is never a habit. */
const FEATURE_OWNED_CATEGORIES: ReadonlySet<string> = new Set(
  Object.values(FEATURE_CUSTOM_CATEGORIES).flatMap((names) => names ?? [])
);

/**
 * The custom measurements a coach can follow as a habit: the yes/no ones the
 * person made, never a feature's own synced data.
 */
export function coachHabitCategories<
  T extends {
    name: string;
    data_type?: string | null;
    is_archived?: boolean | null;
  },
>(categories: readonly T[]): T[] {
  return categories.filter(
    (category) =>
      !category.is_archived &&
      category.data_type === 'boolean' &&
      !FEATURE_OWNED_CATEGORIES.has(category.name)
  );
}
