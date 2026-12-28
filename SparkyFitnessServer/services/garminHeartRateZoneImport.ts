import {
  MAX_MAX_HR,
  MAX_RESTING_HR,
  MIN_MAX_HR,
  MIN_RESTING_HR,
  customFloorsProblem,
  type GarminHeartRateZonesResponse,
} from '@workspace/shared';
import garminConnectService from '../integrations/garminconnect/garminConnectService.js';

/** One sport's entry of Garmin's heart rate zone list (only what is read). */
interface GarminZoneEntry {
  sport?: unknown;
  maxHeartRateUsed?: unknown;
  restingHeartRateUsed?: unknown;
  zone1Floor?: unknown;
  zone2Floor?: unknown;
  zone3Floor?: unknown;
  zone4Floor?: unknown;
  zone5Floor?: unknown;
}

/** Running zones are the ones this app's reports are about; DEFAULT is Garmin's own fallback. */
const SPORT_PREFERENCE = ['RUNNING', 'DEFAULT'];

const whole = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value)
    : null;

const within = (value: number | null, min: number, max: number) =>
  value !== null && value >= min && value <= max ? value : null;

function floorsOf(entry: GarminZoneEntry): number[] | null {
  const floors = [
    whole(entry.zone1Floor),
    whole(entry.zone2Floor),
    whole(entry.zone3Floor),
    whole(entry.zone4Floor),
    whole(entry.zone5Floor),
  ];
  if (floors.some((floor) => floor === null)) return null;
  return customFloorsProblem(floors as number[]) ? null : (floors as number[]);
}

/**
 * The zones to offer from Garmin's per-sport list: running first, then
 * Garmin's default profile, then any sport that has a usable set of floors.
 * Null when no entry has five ascending floors.
 */
export function pickGarminHeartRateZones(
  raw: unknown
): GarminHeartRateZonesResponse | null {
  if (!Array.isArray(raw)) return null;
  const entries = raw.filter(
    (entry): entry is GarminZoneEntry =>
      typeof entry === 'object' && entry !== null
  );
  const usable = entries.filter((entry) => floorsOf(entry) !== null);
  const rank = (entry: GarminZoneEntry) => {
    const index = SPORT_PREFERENCE.indexOf(String(entry.sport ?? ''));
    return index === -1 ? SPORT_PREFERENCE.length : index;
  };
  const best = [...usable].sort((a, b) => rank(a) - rank(b))[0];
  if (!best) return null;
  const custom_floors = floorsOf(best);
  if (!custom_floors) return null;
  return {
    sport: String(best.sport ?? 'DEFAULT'),
    max_heart_rate: within(
      whole(best.maxHeartRateUsed),
      MIN_MAX_HR,
      MAX_MAX_HR
    ),
    resting_heart_rate: within(
      whole(best.restingHeartRateUsed),
      MIN_RESTING_HR,
      MAX_RESTING_HR
    ),
    custom_floors,
  };
}

/** The person's Garmin zones, or null when Garmin has no usable set. */
export async function getGarminHeartRateZones(
  userId: string
): Promise<GarminHeartRateZonesResponse | null> {
  const raw = await garminConnectService.fetchHeartRateZones(userId);
  return pickGarminHeartRateZones(raw);
}
