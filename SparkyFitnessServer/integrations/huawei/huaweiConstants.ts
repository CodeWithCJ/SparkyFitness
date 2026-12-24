/** `exercise_entries.source`, custom measurement source and series source. */
export const HUAWEI_SOURCE = 'Huawei';
/** `external_data_providers.provider_type` and daily `source_provider`. */
export const HUAWEI_PROVIDER = 'huawei';

export const HUAWEI_AUTHORIZE_URL =
  'https://oauth-login.cloud.huawei.com/oauth2/v3/authorize';
export const HUAWEI_TOKEN_URL =
  'https://oauth-login.cloud.huawei.com/oauth2/v3/token';
export const HUAWEI_API_HOST = 'https://health-api.cloud.huawei.com';
export const HUAWEI_API_PATH = '/healthkit/v2';

/** The hosts of Huawei's regional sites; nothing else receives the token. */
export const HUAWEI_API_HOST_PATTERN =
  /^health-api\.cloud\.huawei\.(com|eu|asia|ru)$/;

const scope = (name: string) => `https://www.huawei.com/healthkit/${name}`;

/**
 * Only the data Huawei opens to individual developers. Asking for a scope the
 * person's app was not approved for can make Huawei refuse the sign-in, so the
 * user guide lists exactly these.
 */
export const HUAWEI_SCOPES = [
  'openid',
  scope('step.read'),
  scope('distance.read'),
  scope('calories.read'),
  scope('activityrecord.read'),
  scope('activity.read'),
  scope('location.read'),
  scope('historydata.open.year'),
];

export const HUAWEI_DAILY_DATA_TYPES = {
  steps: {
    dataType: 'com.huawei.continuous.steps.delta',
    field: 'steps',
  },
  distance: {
    dataType: 'com.huawei.continuous.distance.delta',
    field: 'distance',
  },
  activeCalories: {
    dataType: 'com.huawei.continuous.calories.burnt',
    field: 'calories_total',
  },
} as const;

export type HuaweiDailyKind = keyof typeof HUAWEI_DAILY_DATA_TYPES;

export const HUAWEI_DETAIL_DATA_TYPES = [
  'com.huawei.instantaneous.exercise_heart_rate',
  'com.huawei.instantaneous.speed',
  'com.huawei.instantaneous.steps.rate',
  'com.huawei.instantaneous.altitude',
  'com.huawei.instantaneous.location.sample',
];

/** Longest span, in days, of one Huawei query (the documented limit is 31). */
export const HUAWEI_MAX_QUERY_DAYS = 30;
/** Scheduled syncs re-read this far back: watch data reaches the cloud late. */
export const HUAWEI_SCHEDULED_SYNC_DAYS = 7;
