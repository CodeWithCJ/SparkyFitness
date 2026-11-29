/**
 * Display names for workout and health-data sources whose brand name differs
 * from the tag stored in `source` / `provider_name`. Keys are lowercased tags.
 * A source missing here still reads well through `sourceDisplayName`'s
 * fallback, so add one only when the brand needs a different name.
 */
export const SOURCE_BRAND_NAMES: Readonly<Record<string, string>> = {
  healthkit: 'Apple Health', // i18n-ignore
  'health connect': 'Health Connect', // i18n-ignore
  health_connect: 'Health Connect', // i18n-ignore
  googlehealth: 'Google Health', // i18n-ignore
  garmin: 'Garmin', // i18n-ignore
  garmin_fit: 'Garmin', // i18n-ignore
  coros_mcp: 'COROS', // i18n-ignore
  strava: 'Strava', // i18n-ignore
  fitbit: 'Fitbit', // i18n-ignore
  withings: 'Withings', // i18n-ignore
  zeppbridge: 'Zepp', // i18n-ignore
};

/**
 * Readable name for a source tag: the brand name when one is listed, the tag
 * as stored when it is already readable (has a capital or a dot, as in
 * `Polar` or `Intervals.icu`), else the tag's words capitalized
 * (`health_connect` style tags, `suunto` -> `Suunto`).
 */
export function sourceDisplayName(source: string): string {
  const trimmed = source.trim();
  const brand = SOURCE_BRAND_NAMES[trimmed.toLowerCase()];
  if (brand) return brand;
  if (/[A-Z.]/.test(trimmed)) return trimmed;
  return trimmed
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
