import type { CanonicalEquipment } from '@workspace/shared';
import { log } from '../config/logging.js';
import { signedInUserIdOr } from '../db/poolManager.js';
import { getLinkedEquipment } from '../models/exerciseEquipmentLinkRepository.js';
import { describeError } from '../utils/errors.js';

/**
 * The built-in equipment each of the person's linked exercises counts as, so
 * alternatives rank an exercise linked to a safety squat bar with barbell
 * lifts. Links are owner-only, and some exercise routes pass the owner as
 * `authenticatedUserId`, so they are read as the signed-in person from the
 * request: someone acting for the account gets none. Never throws; without
 * the links, exercises rank by their tags alone.
 */
export async function loadLinkedEquipment(
  userId: string,
  authenticatedUserId?: string
): Promise<Map<string, CanonicalEquipment>> {
  try {
    return await getLinkedEquipment(
      userId,
      signedInUserIdOr(authenticatedUserId ?? userId)
    );
  } catch (error) {
    log(
      'warn',
      'Could not load exercise equipment links:',
      describeError(error)
    );
    return new Map();
  }
}

/** An exercise's equipment tags plus what its link counts as, once. */
export function withLinkedEquipment(
  exerciseId: string,
  equipment: readonly string[],
  linked: ReadonlyMap<string, CanonicalEquipment>
): string[] {
  const extra = linked.get(exerciseId);
  if (!extra || equipment.includes(extra)) return [...equipment];
  return [...equipment, extra];
}
