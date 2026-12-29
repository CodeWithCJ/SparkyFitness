import type { WaterContainer } from '../types/measurements';
import { WATER_UNIT_LABELS, volumeFromMl } from './unitConversions';

/**
 * What one press of a water container or quick-add drink preset logs.
 *
 * A container linked to a food carries `volume: 0` deliberately -- its amount
 * lives on the food, so displaying the raw volume showed every drink preset as
 * "0 ml". Linked containers are therefore described by the quantity they log
 * in the linked variant's own unit (mirroring web's `describeContainerPress`).
 */
export function formatContainerPressLabel(
  container: Pick<
    WaterContainer,
    | 'volume'
    | 'unit'
    | 'linked_food_id'
    | 'linked_food_name'
    | 'linked_quantity'
    | 'linked_variant_serving_size'
    | 'linked_variant_serving_unit'
  >
): string {
  if (container.linked_food_id) {
    const unit = container.linked_variant_serving_unit || '';
    const quantity = Number(container.linked_quantity ?? 1);
    if (unit && Number.isFinite(quantity) && quantity > 0) {
      return `${Number(quantity.toFixed(2))} ${unit}`;
    }
    const servingSize = Number(container.linked_variant_serving_size);
    if (unit && Number.isFinite(servingSize) && servingSize > 0) {
      return `${servingSize} ${unit}`;
    }
    return container.linked_food_name || '';
  }

  const displayVolume = volumeFromMl(container.volume, container.unit).toFixed(
    container.unit === 'liter' ? 2 : container.unit === 'oz' ? 1 : 0
  );
  const unitLabel = WATER_UNIT_LABELS[container.unit] ?? container.unit;
  return `${displayVolume} ${unitLabel}`;
}
