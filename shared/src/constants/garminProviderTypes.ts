// The two ways to connect Garmin. Both are the one `external_data_providers`
// row named 'garmin' (unique per user), so connecting one way replaces the
// other, and both store their data under the 'garmin' source.
//
// `garmin` signs in as the Garmin Connect app (email, password, MFA). It reads
// everything the app shows and can send workouts and courses to the watch.
export const GARMIN_PROVIDER_TYPE = 'garmin';

// `garmin_personal` reads with a key the person creates in Garmin Connect
// (Garmin's Personal API). It is Garmin's own sanctioned access, read-only, and
// covers fewer metrics; activities arrive as summaries.
export const GARMIN_PERSONAL_PROVIDER_TYPE = 'garmin_personal';

export const GARMIN_PROVIDER_TYPES = [
  GARMIN_PROVIDER_TYPE,
  GARMIN_PERSONAL_PROVIDER_TYPE,
] as const;

export function isGarminProviderType(type: string | null | undefined): boolean {
  return (GARMIN_PROVIDER_TYPES as readonly string[]).includes(type ?? '');
}

// Where a person creates a Personal API key.
export const GARMIN_PERSONAL_API_KEY_URL =
  'https://connect.garmin.com/app/settings/personalApiToken';
