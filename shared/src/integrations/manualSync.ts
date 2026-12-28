import {
  garminManualSyncResponseSchema,
  zeppBridgeSyncResultSchema,
  type ZeppBridgeSyncResult,
} from '../schemas/api/ManualSync.api.zod.ts';

/**
 * One definition of a manual provider sync for the web and the mobile app:
 * which providers can be synced by hand, which rows can sync, the request each
 * one takes, and how its answer reads. It takes no fetcher of its own; each app
 * passes its own `post`. Ids and data only, no prose.
 */
export const MANUAL_SYNC_PROVIDER_TYPES = [
  'strava',
  'fitbit',
  'oura',
  'dexcom',
  'polar',
  'coros_mcp',
  'withings',
  'garmin',
  'garmin_personal',
  'googlehealth',
  'hevy',
  'liftosaur',
  'intervals',
  'zeppbridge',
  'huawei',
] as const;

export type ManualSyncProviderType =
  (typeof MANUAL_SYNC_PROVIDER_TYPES)[number];

export function isManualSyncProviderType(
  type: string
): type is ManualSyncProviderType {
  return (MANUAL_SYNC_PROVIDER_TYPES as readonly string[]).includes(type);
}

/** Types connected without an access token (their own login or API key). */
const SYNCS_WITHOUT_TOKEN: readonly ManualSyncProviderType[] = [
  'garmin',
  'garmin_personal',
  'hevy',
  'liftosaur',
  'intervals',
  'zeppbridge',
];

/** Types whose sync route answers 202 and finishes on the server later. */
export const MANUAL_SYNC_ASYNC_TYPES: readonly ManualSyncProviderType[] = [
  'googlehealth',
];

/** The status route to poll for an async type: its `lastSyncAt` moves when done. */
export function manualSyncStatusPath(
  type: ManualSyncProviderType
): string | null {
  return type === 'googlehealth' ? '/integrations/googlehealth/status' : null;
}

/** The minimal provider row both apps have from `GET /api/external-providers`. */
export interface ManualSyncProviderRow {
  id: string;
  provider_type: string;
  is_active: boolean;
  has_token?: boolean;
}

/** Active, a sync type, and connected (a token, or a type that needs none). */
export function canManuallySync(provider: ManualSyncProviderRow): boolean {
  if (!provider.is_active || !isManualSyncProviderType(provider.provider_type))
    return false;
  return (
    (SYNCS_WITHOUT_TOKEN as readonly string[]).includes(
      provider.provider_type
    ) || provider.has_token === true
  );
}

/** The rows a sync would run, in their given order; `only` narrows to one type. */
export function manualSyncTargets<T extends ManualSyncProviderRow>(
  rows: readonly T[],
  only?: ManualSyncProviderType
): T[] {
  return rows.filter(
    (row) =>
      canManuallySync(row) && (only == null || row.provider_type === only)
  );
}

/** The connected sync types, each once, in the fixed order of the list above. */
export function connectedManualSyncTypes(
  rows: readonly ManualSyncProviderRow[]
): ManualSyncProviderType[] {
  const connected = new Set(
    manualSyncTargets(rows).map((row) => row.provider_type)
  );
  return MANUAL_SYNC_PROVIDER_TYPES.filter((type) => connected.has(type));
}

/** Per-sync troubleshooting options; the server ignores them unless an admin enabled them. */
export interface ManualSyncMockOptions {
  saveMockData?: boolean;
  dataSource?: string;
}

export interface ManualSyncOptions {
  startDate?: string;
  endDate?: string;
  fullSync?: boolean;
  mock?: ManualSyncMockOptions;
}

export interface ManualSyncRequest {
  /** Under `/api`, e.g. `/integrations/garmin/sync`. */
  path: string;
  method: 'POST';
  body: Record<string, unknown>;
}

const ROUTE_SEGMENT: Partial<Record<ManualSyncProviderType, string>> = {
  coros_mcp: 'coros',
  // Both Garmin connection kinds share one sync route.
  garmin_personal: 'garmin',
};

/** Types whose route needs the provider row's id in the body. */
const BODY_HAS_PROVIDER_ID: readonly ManualSyncProviderType[] = [
  'polar',
  'coros_mcp',
  'hevy',
  'liftosaur',
  'intervals',
  'zeppbridge',
];

/** Types that never took the troubleshooting options. */
const IGNORES_MOCK: readonly ManualSyncProviderType[] = [
  'liftosaur',
  'zeppbridge',
];

/** The request that syncs one provider row of `type`. */
export function manualSyncRequest(
  type: ManualSyncProviderType,
  providerId?: string,
  options: ManualSyncOptions = {}
): ManualSyncRequest {
  const base =
    type === 'withings'
      ? '/withings/sync'
      : `/integrations/${ROUTE_SEGMENT[type] ?? type}/sync`;
  const fullSync =
    options.fullSync === true && (type === 'hevy' || type === 'liftosaur');
  return {
    path: fullSync ? `${base}?fullSync=true` : base,
    method: 'POST',
    body: {
      ...(BODY_HAS_PROVIDER_ID.includes(type) && providerId !== undefined
        ? { providerId }
        : {}),
      startDate: options.startDate,
      endDate: options.endDate,
      ...(IGNORES_MOCK.includes(type) ? {} : options.mock),
    },
  };
}

export type ManualSyncOutcome =
  | { status: 'ok' }
  | {
      status: 'partial';
      kind: 'garmin';
      failedPhases: string[];
      serviceUnreachable: boolean;
    }
  | { status: 'partial'; kind: 'zeppbridge'; result: ZeppBridgeSyncResult }
  /** 409 `SYNC_ALREADY_RUNNING`: another sync of this provider holds the claim. */
  | { status: 'busy' }
  | { status: 'failed'; httpStatus?: number };

/** How a sync's 2xx answer reads. Garmin and ZeppBridge can answer 200 with problems. */
export function readManualSyncResponse(
  type: ManualSyncProviderType,
  body: unknown
): ManualSyncOutcome {
  if (type === 'garmin' || type === 'garmin_personal') {
    const parsed = garminManualSyncResponseSchema.safeParse(body);
    if (
      parsed.success &&
      (parsed.data.serviceUnreachable || parsed.data.failedPhases.length > 0)
    ) {
      return {
        status: 'partial',
        kind: 'garmin',
        failedPhases: parsed.data.failedPhases,
        serviceUnreachable: parsed.data.serviceUnreachable,
      };
    }
  }
  if (type === 'zeppbridge') {
    const parsed = zeppBridgeSyncResultSchema.safeParse(body);
    if (
      parsed.success &&
      (parsed.data.failed > 0 || parsed.data.workoutDetailsFailed > 0)
    ) {
      return { status: 'partial', kind: 'zeppbridge', result: parsed.data };
    }
  }
  return { status: 'ok' };
}

/** How a failed request reads: 409 `SYNC_ALREADY_RUNNING` is busy, not an error. */
export function readManualSyncError(
  httpStatus: number | undefined,
  code?: string
): ManualSyncOutcome {
  if (httpStatus === 409 && code === 'SYNC_ALREADY_RUNNING') {
    return { status: 'busy' };
  }
  return { status: 'failed', ...(httpStatus != null ? { httpStatus } : {}) };
}

export interface ManualSyncResult {
  providerId: string;
  type: ManualSyncProviderType;
  outcome: ManualSyncOutcome;
}

/**
 * Syncs the targets one at a time and never throws: a provider that errors is
 * a `failed` result and the next one still runs. `post` throws on a non-2xx
 * answer; `errorOf` reads the status and code out of what it threw.
 */
export async function runManualSync(
  targets: readonly ManualSyncProviderRow[],
  post: (
    request: ManualSyncRequest,
    target: ManualSyncProviderRow & { provider_type: ManualSyncProviderType }
  ) => Promise<unknown>,
  errorOf: (error: unknown) => { status?: number; code?: string },
  options: ManualSyncOptions = {}
): Promise<ManualSyncResult[]> {
  const results: ManualSyncResult[] = [];
  for (const target of targets) {
    if (!isManualSyncProviderType(target.provider_type)) continue;
    const type = target.provider_type;
    try {
      const body = await post(
        manualSyncRequest(type, target.id, options),
        target as ManualSyncProviderRow & {
          provider_type: ManualSyncProviderType;
        }
      );
      results.push({
        providerId: target.id,
        type,
        outcome: readManualSyncResponse(type, body),
      });
    } catch (error) {
      const { status, code } = errorOf(error);
      results.push({
        providerId: target.id,
        type,
        outcome: readManualSyncError(status, code),
      });
    }
  }
  return results;
}

export interface ManualSyncSummary {
  ok: number;
  partial: ManualSyncResult[];
  busy: ManualSyncResult[];
  failed: ManualSyncResult[];
}

export function summarizeManualSync(
  results: readonly ManualSyncResult[]
): ManualSyncSummary {
  const summary: ManualSyncSummary = {
    ok: 0,
    partial: [],
    busy: [],
    failed: [],
  };
  for (const result of results) {
    switch (result.outcome.status) {
      case 'ok':
        summary.ok++;
        break;
      case 'partial':
        summary.partial.push(result);
        break;
      case 'busy':
        summary.busy.push(result);
        break;
      case 'failed':
        summary.failed.push(result);
        break;
    }
  }
  return summary;
}
