import { log } from '../config/logging.js';
import externalProviderRepository, {
  type SyncConnection,
} from '../models/externalProviderRepository.js';
import { runOutsideAbortScope } from '../utils/abortScope.js';
import { startProviderSyncAfterCooldown } from './providerSyncClaim.js';
import {
  PROVIDER_SYNC_CONFIGS,
  type ProviderSyncConfig,
} from './providerSyncScheduler.js';

/**
 * On-demand provider sync for the chat and MCP tools.
 *
 * It runs the scheduled sync's own per-account step for each connected
 * provider, so it covers every provider the scheduler does and re-reads the
 * same recent days, never older ones. Callers get a status and a time per
 * provider: nothing a provider returned or threw is passed on.
 */

/** How long a call waits before answering "still running". */
export const SYNC_WAIT_MS = 50_000;
/**
 * No new sync this soon after a successful one or an earlier call. Checked in
 * the claim statement, so it holds across restarts and server instances.
 */
export const MIN_INTERVAL_MINUTES = 5;

/** Every provider type the server can pull from. */
export const SYNCABLE_PROVIDER_TYPES: readonly string[] =
  PROVIDER_SYNC_CONFIGS.flatMap((config) => config.types);

export type ProviderSyncOutcome =
  | 'synced'
  | 'incomplete'
  | 'failed'
  | 'still_running'
  | 'already_running'
  | 'recently_tried'
  | 'disconnected'
  | 'checked';

export interface ProviderSyncStatus {
  /** The registry's own name, never the user's free-text connection name. */
  label: string;
  outcome: ProviderSyncOutcome;
  lastSyncAt: Date | null;
}

interface Attempt {
  startedAt: number;
  state: 'running' | 'synced' | 'incomplete' | 'failed';
}

// The last sync this process started per connection, only so a check_only
// call can report one that failed or is still running, neither of which moves
// last_sync_at. The cooldown and the running check are the claim's.
const attempts = new Map<string, Attempt>();

interface Target {
  config: ProviderSyncConfig;
  connection: SyncConnection;
  label: string;
}

function toDate(
  value: SyncConnection['last_sync_at'] | undefined
): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function findTargets(
  userId: string,
  providerType?: string
): Promise<Target[]> {
  const types = providerType ? [providerType] : [...SYNCABLE_PROVIDER_TYPES];
  const connections = await externalProviderRepository.getSyncConnections(
    userId,
    types
  );
  return PROVIDER_SYNC_CONFIGS.flatMap((config) =>
    connections
      .filter((connection) => config.types.includes(connection.provider_type))
      .map((connection, index) => ({
        config,
        connection,
        label: index === 0 ? config.name : `${config.name} (${index + 1})`,
      }))
  );
}

/** The connection as it is now, or null when it is gone or inactive. */
async function readConnection(
  userId: string,
  connection: SyncConnection
): Promise<SyncConnection | null> {
  const current = await externalProviderRepository.getSyncConnections(userId, [
    connection.provider_type,
  ]);
  return current.find((row) => row.id === connection.id) ?? null;
}

// A sync service leaves last_sync_at alone when a fetch it treats as required
// failed, so an unchanged time after a run means part of it is missing. A moved
// time does not prove every fetch succeeded: an optional one may have failed,
// and Fitbit and Polar treat none as required.
function lastSyncMoved(
  before: SyncConnection,
  after: SyncConnection | null
): boolean {
  const afterAt = toDate(after?.last_sync_at);
  const beforeAt = toDate(before.last_sync_at);
  return !!afterAt && (!beforeAt || afterAt > beforeAt);
}

async function runOne(
  userId: string,
  target: Target
): Promise<ProviderSyncOutcome> {
  const { config, connection } = target;
  const attempt: Attempt = { startedAt: Date.now(), state: 'running' };
  // A chat turn runs its tools inside the turn's abort scope. Started there,
  // the sync would be cut short when the user presses Stop or the turn times
  // out, after this tool may already have answered "still running". Leaving
  // that scope here covers only the claim statement, which is fenced by its
  // own predicates: the sync itself runs inside the scope the claim opens, so
  // a lost claim or a stall still stops it.
  const started = await runOutsideAbortScope(() =>
    startProviderSyncAfterCooldown(
      { userId, providerId: connection.id },
      MIN_INTERVAL_MINUTES,
      async () => {
        // Read again under the claim, so a sync that finished before it is not
        // credited to this one, and a connection removed or switched off since
        // the list was read is left alone.
        const before = await readConnection(userId, connection);
        if (!before) return 'disconnected';
        target.connection = before;
        attempts.set(connection.id, attempt);
        await (config.syncNow ?? config.sync)(before);
        const after = await readConnection(userId, before);
        // Kept so a reply sent before every sync has finished shows this time.
        if (after) target.connection = after;
        const outcome = lastSyncMoved(before, after) ? 'synced' : 'incomplete';
        attempt.state = outcome;
        return outcome;
      }
    )
  );
  if (typeof started === 'string') return started;
  try {
    return await started.running;
  } catch (error) {
    attempt.state = 'failed';
    throw error;
  }
}

/** What a call that starts nothing says about a connection. */
function reportedOutcome({ connection }: Target): ProviderSyncOutcome {
  const attempt = attempts.get(connection.id);
  if (!attempt) return 'checked';
  if (attempt.state === 'running') return 'still_running';
  const lastSyncAt = toDate(connection.last_sync_at);
  // A later successful sync supersedes what an earlier attempt reported.
  if (lastSyncAt && lastSyncAt.getTime() >= attempt.startedAt) return 'checked';
  return attempt.state === 'synced' ? 'checked' : attempt.state;
}

function syncAll(
  userId: string,
  targets: Target[],
  waitedTooLong: Promise<'still_running'>
): Promise<ProviderSyncOutcome[]> {
  return Promise.all(
    targets.map((target) =>
      Promise.race([
        // Caught here so a sync failing after the wait is still handled.
        runOne(userId, target).catch((error: unknown) => {
          log(
            'warn',
            `[providerSyncNow] On-demand ${target.config.name} sync failed for user ${userId}: ${error instanceof Error ? error.message : String(error)}`
          );
          return 'failed' as const;
        }),
        waitedTooLong,
      ])
    )
  );
}

/**
 * Syncs the user's own connected providers, or one provider type, and returns
 * a status for each connection. An empty list means none is connected.
 */
export async function syncProvidersNow(
  userId: string,
  options: { providerType?: string; checkOnly?: boolean } = {}
): Promise<ProviderSyncStatus[]> {
  const targets = await findTargets(userId, options.providerType);
  if (targets.length === 0) return [];

  let outcomes: ProviderSyncOutcome[];
  let latest = targets;
  if (options.checkOnly) {
    outcomes = targets.map(reportedOutcome);
  } else {
    // One wait covers the syncs and the re-read after them.
    let timer: NodeJS.Timeout | undefined;
    const waitedTooLong = new Promise<'still_running'>((resolve) => {
      timer = setTimeout(() => resolve('still_running'), SYNC_WAIT_MS);
    });
    try {
      outcomes = await syncAll(userId, targets, waitedTooLong);
      // The syncs have already run, so a failed or late re-read only costs the
      // new times of syncs still running; finished ones carry their own.
      latest = await Promise.race([
        findTargets(userId, options.providerType).catch(() => targets),
        waitedTooLong.then(() => targets),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  return targets.map((target, index) => ({
    label: target.label,
    outcome: outcomes[index],
    lastSyncAt: toDate(
      (
        latest.find((row) => row.connection.id === target.connection.id) ??
        target
      ).connection.last_sync_at
    ),
  }));
}
