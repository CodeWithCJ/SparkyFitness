import { labelledServingOf } from '@workspace/shared';
import type { LastLoggedPortion } from '../services/api/foodEntriesApi';

/** What the starting quantity reads from one of a food's variants. */
export interface StartingVariant {
  id: string;
  serving_size?: number | null;
  serving_unit?: string | null;
  serving_description?: string | null;
}

/** Where a food's amount starts, as chosen by the "last used" or "serving" setting. */
export interface StartingChoice {
  variantId: string;
  quantity: number;
}

const isPickable = (
  variantId: string,
  pickableIds: readonly string[]
): boolean => pickableIds.includes(variantId);

/**
 * The "labelled serving" start (#3929): the serving a label names, not the
 * 100 g reference, with its own size. Undefined when the food has none or it is
 * not offered in the unit picker, so the caller keeps the normal start.
 */
export function labelledServingStart(
  variants: readonly StartingVariant[],
  pickableIds: readonly string[]
): StartingChoice | undefined {
  const labelled = labelledServingOf(
    variants.filter((variant) => isPickable(variant.id, pickableIds))
  );
  if (!labelled) return undefined;
  const quantity = labelled.serving_size;
  return typeof quantity === 'number' &&
    Number.isFinite(quantity) &&
    quantity > 0
    ? { variantId: labelled.id, quantity }
    : undefined;
}

/**
 * The "last used" start (#3929): the amount last logged for the food, in the
 * variant it was logged in (when that variant still has the unit it was logged in), else in
 * a variant with the same unit. Undefined when
 * there is no last amount or no variant matches, so the caller keeps the normal
 * start.
 */
export function lastUsedStart(
  variants: readonly StartingVariant[],
  pickableIds: readonly string[],
  last: LastLoggedPortion | null | undefined
): StartingChoice | undefined {
  if (!last || !Number.isFinite(last.quantity) || last.quantity <= 0) {
    return undefined;
  }
  const pickable = variants.filter((variant) =>
    isPickable(variant.id, pickableIds)
  );
  // The amount was logged in `last.unit`. A variant whose unit has changed since (g to kg)
  // would turn that amount into another quantity, so the id only counts with the same unit.
  const match =
    pickable.find(
      (variant) =>
        variant.id === last.variant_id && variant.serving_unit === last.unit
    ) ?? pickable.find((variant) => variant.serving_unit === last.unit);
  return match ? { variantId: match.id, quantity: last.quantity } : undefined;
}
