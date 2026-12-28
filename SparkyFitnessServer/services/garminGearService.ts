import type { GarminGearListResponse } from '@workspace/shared';
import garminConnectService from '../integrations/garminconnect/garminConnectService.js';

/** One entry of Garmin's gear list (only what is read). */
interface GarminGearEntry {
  uuid?: unknown;
  gearPk?: unknown;
  displayName?: unknown;
  customMakeModel?: unknown;
  gearMakeName?: unknown;
  gearModelName?: unknown;
  gearTypeName?: unknown;
  gearStatusName?: unknown;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/** "Brand Model" from Garmin's separate make and model fields. */
function makeAndModel(gear: GarminGearEntry): string | null {
  const make = text(gear.gearMakeName);
  const model = text(gear.gearModelName);
  if (make && model) return `${make} ${model}`;
  return make ?? model;
}

/**
 * The gear to offer from Garmin's list: pieces with an id, named by the
 * person's own label, else the make and model. Retired gear is flagged, not
 * dropped, so an old run's pair can still be linked.
 */
export function pickGarminGear(raw: unknown): GarminGearListResponse {
  if (!Array.isArray(raw)) return [];
  const items: GarminGearListResponse = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const gear = entry as GarminGearEntry;
    const uuid = text(gear.uuid);
    if (!uuid) continue;
    items.push({
      uuid,
      name:
        text(gear.displayName) ??
        text(gear.customMakeModel) ??
        makeAndModel(gear) ??
        uuid,
      type: text(gear.gearTypeName),
      retired: String(gear.gearStatusName ?? '').toLowerCase() === 'retired',
    });
  }
  return items;
}

/** The person's Garmin gear. */
export async function listGarminGear(
  userId: string
): Promise<GarminGearListResponse> {
  return pickGarminGear(await garminConnectService.fetchGarminGear(userId));
}
