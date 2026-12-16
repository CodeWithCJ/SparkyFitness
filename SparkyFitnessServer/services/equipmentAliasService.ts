import type { EquipmentAlias } from '@workspace/shared';
import { aliasNamesFor, equipmentAliasesFor } from '@workspace/shared';
import { log } from '../config/logging.js';
import { signedInUserIdOr } from '../db/poolManager.js';
import { getGymMachines } from '../models/gymMachineRepository.js';
import { getPlateInventory } from '../models/plateInventoryRepository.js';
import { describeError } from '../utils/errors.js';

/**
 * The person's own equipment names and what each counts as: their named bars
 * (barbell, or E-Z curl bar for an EZ bar) and plate-loaded machines
 * (machine). Read as the signed-in person, so someone acting on the owner's
 * behalf, who cannot read the owner's plates and bars, gets only what RLS
 * lets them see. The signed-in person comes from the request, not the
 * argument, because some exercise routes pass the owner there. Never throws:
 * without the list, names stay unknown tags.
 */
export async function loadEquipmentAliases(
  userId: string,
  authenticatedUserId?: string
): Promise<Map<string, EquipmentAlias>> {
  try {
    const actor = signedInUserIdOr(authenticatedUserId ?? userId);
    const [inventory, machines] = await Promise.all([
      getPlateInventory(userId, actor),
      getGymMachines(userId, actor),
    ]);
    return equipmentAliasesFor(inventory?.bars, machines);
  } catch (error) {
    log('warn', 'Could not load equipment aliases:', describeError(error));
    return new Map();
  }
}

/**
 * An exercise list's equipment filter widened with the person's own names
 * that count as a chosen equipment, so filtering by Barbell also lists an
 * exercise tagged only "Safety squat bar". The filter matches stored tags
 * exactly, so the names are added as they are stored. Anything that is not
 * a non-empty list is returned as it is.
 */
export async function withOwnEquipmentNames<T>(
  userId: string,
  authenticatedUserId: string | undefined,
  filter: T
): Promise<T | string[]> {
  if (!Array.isArray(filter) || filter.length === 0) return filter;
  const values = filter.filter(
    (value): value is string => typeof value === 'string'
  );
  const aliases = await loadEquipmentAliases(userId, authenticatedUserId);
  const extra = aliasNamesFor(values, aliases).filter(
    (name) => !values.includes(name)
  );
  return extra.length > 0 ? [...values, ...extra] : filter;
}
