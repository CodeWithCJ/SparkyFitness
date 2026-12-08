import { tool } from 'ai';
import { z } from 'zod';
import { utcToLocalDateTimeInput } from '@workspace/shared';
import { log } from '../../config/logging.js';
import {
  SYNCABLE_PROVIDER_TYPES,
  syncProvidersNow,
  type ProviderSyncOutcome,
  type ProviderSyncStatus,
} from '../../services/providerSyncNowService.js';
import {
  ERRORS,
  formatZodError,
  isPermissionDenied,
  toolError,
} from './errors.js';

const providerSyncSchema = z
  .object({
    provider: z
      .enum(SYNCABLE_PROVIDER_TYPES as [string, ...string[]])
      .optional()
      .describe(
        'One provider type to sync. Omit to sync every connected provider.'
      ),
    check_only: z
      .boolean()
      .optional()
      .describe('Report each last sync time without starting a sync.'),
  })
  .strict();

const OUTCOME_TEXT: Record<ProviderSyncOutcome, string> = {
  synced: 'synced just now.',
  incomplete:
    'the sync finished without reading everything, so its last sync time is unchanged.',
  failed: 'the sync failed. The connection can be checked in Settings.',
  still_running: 'still syncing in the background.',
  already_running: 'a sync is already running.',
  recently_tried:
    'synced or tried in the last 5 minutes, so no new sync was started.',
  disconnected: 'no longer connected, so no sync was started.',
  checked: 'no sync requested.',
};

// Built only from the fixed texts above, the registry's provider names and
// timestamps. Nothing a provider returned or threw belongs in here.
export function formatProviderSync(
  statuses: ProviderSyncStatus[],
  tz: string,
  checkOnly = false
): string {
  if (statuses.length === 0) {
    return 'No connected provider to sync. Data that a phone or another app sends to SparkyFitness cannot be pulled from here.';
  }
  const lines = [
    '# Provider sync',
    ...statuses.map(({ label, outcome, lastSyncAt }) => {
      const when = lastSyncAt
        ? utcToLocalDateTimeInput(lastSyncAt.toISOString(), tz).replace(
            'T',
            ' '
          )
        : 'never';
      return `- ${label}: ${OUTCOME_TEXT[outcome]} Last successful sync: ${when}`;
    }),
  ];
  if (
    statuses.some(
      ({ outcome }) =>
        outcome === 'still_running' || outcome === 'already_running'
    )
  ) {
    lines.push('Call again with check_only: true in a minute.');
  }
  if (!checkOnly) {
    lines.push(
      'Each provider re-reads the same recent days as its automatic sync. For older days, use the Sync button in the app.'
    );
  }
  return lines.join('\n');
}

export function buildProviderSyncTools(userId: string, tz: string) {
  return {
    sparky_sync_providers: tool({
      description:
        "Pull fresh data from the user's connected providers (such as Garmin, Fitbit, Withings, Oura, Strava or Hevy) now instead of waiting for the next automatic sync. Use it when today's figures from a provider may be out of date, or when the user says SparkyFitness is behind. Syncs every connected provider, or only the one named by provider. Each re-reads the same recent days as its automatic sync, so there is no date to choose, and none is started within 5 minutes of the last one. Waits up to 50 seconds; a longer sync continues in the background. Returns a status and last sync time per provider, not the data: read that afterwards with the other tools.",
      inputSchema: providerSyncSchema,
      execute: async (rawArgs) => {
        const parsed = providerSyncSchema.safeParse(rawArgs ?? {});
        if (!parsed.success) return formatZodError(parsed.error);
        const { provider, check_only } = parsed.data;
        try {
          const statuses = await syncProvidersNow(userId, {
            providerType: provider,
            checkOnly: check_only,
          });
          return formatProviderSync(statuses, tz, check_only);
        } catch (error) {
          log('error', '[Provider Sync Tool] sparky_sync_providers:', error);
          if (isPermissionDenied(error)) return ERRORS.NOT_ALLOWED();
          return toolError(
            'SYNC_FAILED',
            'The provider sync could not be run.',
            'Tell the user; they can run the sync from Settings in the app.'
          );
        }
      },
    }),
  };
}
