import type { CustomMeasurementEntry } from '../types/customMeasurements';
import type { CustomOp } from './customMeasurementsForm';
import { kgToLbs, lbsToKg, type WeightDisplayMode } from './unitConversions';

/**
 * A custom measurement kept in kg (such as the skeletal muscle mass a body
 * composition scan adds) is shown and typed in pounds for an account that
 * weighs in lbs or stones, as the website does. It stays in kg on the server.
 */

interface UnitCategory {
  id: string;
  measurement_type?: string | null;
  data_type?: string | null;
}

export const isKgCategoryShownInLbs = (
  category: UnitCategory,
  weightMode: WeightDisplayMode
): boolean =>
  weightMode !== 'kg' &&
  category.measurement_type?.toLowerCase() === 'kg' &&
  (category.data_type === 'numeric' || category.data_type == null);

const lbsCategoryIds = (
  categories: readonly UnitCategory[],
  weightMode: WeightDisplayMode
) =>
  new Set(
    categories
      .filter((category) => isKgCategoryShownInLbs(category, weightMode))
      .map((category) => category.id)
  );

const toShown = <V>(value: V): V | number => {
  const kg = Number(value);
  return value === '' || value === null || !Number.isFinite(kg)
    ? value
    : Math.round(kgToLbs(kg) * 10) / 10;
};

/** Entries as the form shows them. */
export function customEntriesInShownUnit<
  E extends Pick<CustomMeasurementEntry, 'category_id' | 'value'>,
>(
  entries: E[] | undefined,
  categories: readonly UnitCategory[],
  weightMode: WeightDisplayMode
): E[] | undefined {
  const ids = lbsCategoryIds(categories, weightMode);
  if (!entries || ids.size === 0) return entries;
  return entries.map((entry) =>
    ids.has(entry.category_id)
      ? { ...entry, value: toShown(entry.value) as E['value'] }
      : entry
  );
}

/** What was typed, back in kg for the server. */
export function customOpsInStoredUnit(
  operations: CustomOp[],
  categories: readonly UnitCategory[],
  weightMode: WeightDisplayMode
): CustomOp[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  return operations.map((op) => {
    if (op.kind !== 'save' || typeof op.value !== 'number') return op;
    const category = byId.get(op.categoryId);
    const observedUnit = op.expectedUnit ?? category?.measurement_type;
    const isNumeric =
      category?.data_type === 'numeric' || category?.data_type == null;
    if (
      weightMode !== 'kg' &&
      isNumeric &&
      observedUnit?.trim().toLowerCase() === 'kg'
    ) {
      return { ...op, value: Math.round(lbsToKg(op.value) * 1000) / 1000 };
    }
    return op;
  });
}
