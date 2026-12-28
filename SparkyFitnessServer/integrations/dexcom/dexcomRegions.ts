/**
 * Dexcom serves each account from one regional host. The region is a closed
 * choice kept in the provider row's `base_url` as one of these keys; a stored
 * value is only ever looked up here, never used as a URL itself.
 */
export const DEXCOM_REGION_HOSTS = {
  us: 'https://api.dexcom.com',
  eu: 'https://api.dexcom.eu',
  jp: 'https://api.dexcom.jp',
  sandbox: 'https://sandbox-api.dexcom.com',
} as const;

export type DexcomRegion = keyof typeof DEXCOM_REGION_HOSTS;

export const DEFAULT_DEXCOM_REGION: DexcomRegion = 'us';

export const DEXCOM_REGIONS = Object.keys(
  DEXCOM_REGION_HOSTS
) as DexcomRegion[];

export function isDexcomRegion(value: unknown): value is DexcomRegion {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(DEXCOM_REGION_HOSTS, value)
  );
}

/**
 * The region to store for a provider save: empty means the default, a known
 * key (any case, surrounding spaces ignored) is kept, anything else throws.
 */
export function normalizeDexcomRegion(value: unknown): DexcomRegion {
  if (value === undefined || value === null) return DEFAULT_DEXCOM_REGION;
  if (typeof value !== 'string') {
    throw new Error(
      `Dexcom region must be one of: ${DEXCOM_REGIONS.join(', ')}.`
    );
  }
  const key = value.trim().toLowerCase();
  if (key === '') return DEFAULT_DEXCOM_REGION;
  if (!isDexcomRegion(key)) {
    throw new Error(
      `Dexcom region must be one of: ${DEXCOM_REGIONS.join(', ')}.`
    );
  }
  return key;
}

/** The API host for a stored region; an unset or unknown value reads as US. */
export function dexcomHostFor(storedRegion: unknown): string {
  const key =
    typeof storedRegion === 'string' ? storedRegion.trim().toLowerCase() : '';
  return isDexcomRegion(key)
    ? DEXCOM_REGION_HOSTS[key]
    : DEXCOM_REGION_HOSTS[DEFAULT_DEXCOM_REGION];
}
