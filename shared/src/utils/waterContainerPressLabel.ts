export type WaterContainerPressUnit = 'ml' | 'oz' | 'liter';

export interface WaterContainerPressLabelInput<TUnit extends string = string> {
  volume: number;
  unit: TUnit;
  servings_per_container?: number | null;
  linked_food_id?: string | null;
  linked_food_name?: string | null;
  linked_quantity?: number | string | null;
  linked_variant_serving_size?: number | string | null;
  linked_variant_serving_unit?: string | null;
}

export interface FormatWaterContainerPressLabelOptions<
  TUnit extends string = string,
> {
  /** Divide unlinked container volume by `servings_per_container`. */
  perServing?: boolean;
  /** Converts stored millilitres to the container's display unit. */
  convertMlToUnit: (volumeMl: number, unit: TUnit) => number;
  /** Formats linked food quantities and serving-size fallbacks. */
  formatLinkedNumber: (value: number) => string;
  /** Formats unlinked display volumes after unit conversion. */
  formatVolumeNumber: (value: number, unit: TUnit) => string;
  /** Optionally maps stored unit codes (e.g. `liter`) to display labels. */
  formatUnitLabel?: (unit: TUnit) => string;
}

/**
 * Formats what one press of a water container or quick-add drink preset logs.
 *
 * Food-linked containers store `volume: 0` deliberately, so they are described
 * by their linked quantity (or variant serving size fallback) and unit.
 * Unlinked containers use stored volume (divided by `servings_per_container`
 * when `perServing` is enabled for one-tap quick-add surfaces).
 */
export function formatWaterContainerPressLabel<TUnit extends string = string>(
  container: WaterContainerPressLabelInput<TUnit>,
  options: FormatWaterContainerPressLabelOptions<TUnit>
): string {
  const {
    perServing = false,
    convertMlToUnit,
    formatLinkedNumber,
    formatVolumeNumber,
    formatUnitLabel = (unit) => unit,
  } = options;

  if (container.linked_food_id) {
    const unit = container.linked_variant_serving_unit || '';
    const quantity = Number(container.linked_quantity ?? 1);
    if (unit && Number.isFinite(quantity) && quantity > 0) {
      return `${formatLinkedNumber(quantity)} ${unit}`;
    }
    const servingSize = Number(container.linked_variant_serving_size);
    if (unit && Number.isFinite(servingSize) && servingSize > 0) {
      return `${formatLinkedNumber(servingSize)} ${unit}`;
    }
    return container.linked_food_name || '';
  }

  const servingsCount = Number(container.servings_per_container);
  const servings =
    perServing && Number.isFinite(servingsCount) && servingsCount > 0
      ? servingsCount
      : 1;
  const converted = convertMlToUnit(
    container.volume / servings,
    container.unit
  );
  return `${formatVolumeNumber(converted, container.unit)} ${formatUnitLabel(container.unit)}`;
}
