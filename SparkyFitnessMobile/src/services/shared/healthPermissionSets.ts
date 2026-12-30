import { addLog } from '../LogService';
import type { WritebackAccount } from './writebackAccount';
import type { PreferenceFunctions } from './preferences';
import { HEALTH_METRICS } from '../../HealthMetrics';
import { healthMetricPermissions } from '../../utils/healthPermissionGrants';
import {
  WRITEBACK_METRICS,
  writebackMetricPermissions,
} from '../../WritebackMetrics';
import type {
  PermissionRequest,
  HealthMetricStates,
} from '../../types/healthRecords';

/**
 * Why a request may carry a direction the caller did not ask about.
 *
 * The platform authorization sheet is authoritative for every row it displays:
 * confirming it commits the state of each visible toggle. Asking for one direction
 * while the other is already enabled can therefore leave the omitted direction sitting
 * at its default (off) state — which is how enabling read ends up switching write back
 * off, and vice versa.
 *
 * So whenever both directions of a record type are enabled, they are requested together.
 * This changes only what a single request *contains*. The two toggles remain independent
 * opt-ins with independent prefs, the sheet still exposes a per-row toggle, and a
 * direction that is switched off is never requested for.
 */

// Re-read consent for each recovery day. A failed read holds the cursor,
// but other explicitly enabled metrics can still be exported.
export async function loadActiveWritebackMetrics(
  account: WritebackAccount,
  load: PreferenceFunctions['loadHealthPreference'],
  retryMetrics?: ReadonlySet<string>
) {
  const candidates = retryMetrics
    ? WRITEBACK_METRICS.filter((metric) => retryMetrics.has(metric.id))
    : WRITEBACK_METRICS;
  const settings = await Promise.allSettled(
    candidates.map((metric) =>
      load<boolean>(account.key(metric.preferenceKey), 'permission')
    )
  );
  const active = candidates.filter((_, index) => {
    const setting = settings[index];
    return setting.status === 'fulfilled' && setting.value === true;
  });
  const unreadable = new Set(
    candidates
      .filter((_, index) => settings[index].status === 'rejected')
      .map((metric) => metric.id)
  );
  const failed = unreadable.size > 0;
  if (failed)
    addLog(
      '[Writeback] Could not read all export settings. Skipping affected metrics and keeping the sync cursor.',
      'WARNING'
    );
  return { active, failed, unreadable };
}

/** Write permissions for writeback metrics that are enabled, optionally scoped to record types. */
export const enabledWritebackPermissions = (
  writebackStates: Record<string, boolean>,
  recordTypes?: ReadonlySet<string>
): PermissionRequest[] =>
  WRITEBACK_METRICS.filter(
    (metric) =>
      writebackStates[metric.id] === true &&
      (!recordTypes || recordTypes.has(metric.permission.recordType))
  ).flatMap(
    (metric) => writebackMetricPermissions(metric) as PermissionRequest[]
  );

/** Required permissions for enabled writeback metrics (excluding optional extras). */
export const enabledRequiredWritebackPermissions = (
  writebackStates: Record<string, boolean>
): PermissionRequest[] =>
  WRITEBACK_METRICS.filter(
    (metric) => writebackStates[metric.id] === true
  ).flatMap((metric) => [
    metric.permission,
    ...(metric.extraPermissions ?? [])
      .filter((permission) => !permission.optional)
      .map(({ accessType, recordType }) => ({ accessType, recordType })),
  ]);

/** Read permissions for enabled read metrics covering a record type. */
export const enabledReadPermissionsForRecordType = (
  healthMetricStates: HealthMetricStates,
  recordType: string
): PermissionRequest[] =>
  HEALTH_METRICS.filter(
    (metric) =>
      metric.recordType === recordType &&
      healthMetricStates[metric.stateKey] === true
  ).flatMap((metric) => healthMetricPermissions(metric));

// Local read setup also works without a verified export profile. Native
// request adapters preserve existing OS write grants independently.
async function loadEnabledReads(
  loadHealthPreference: PreferenceFunctions['loadHealthPreference']
) {
  const read: PermissionRequest[] = [];
  for (const metric of HEALTH_METRICS) {
    if (
      (await loadHealthPreference<boolean>(
        metric.preferenceKey,
        'permission'
      )) === true
    ) {
      read.push(...healthMetricPermissions(metric));
    }
  }

  return read;
}

// Device reads are independent of the current profile. Profile preferences
// can only add requests for that verified account. Native adapters separately
// preserve granted write types even when the profile is unavailable.
export const loadAllEnabledPermissions = async (
  loadHealthPreference: PreferenceFunctions['loadHealthPreference'],
  account: WritebackAccount | null
): Promise<PermissionRequest[]> => {
  account?.check();
  const read = await loadEnabledReads(loadHealthPreference);
  if (!account) return read;
  const write: PermissionRequest[] = [];
  for (const metric of WRITEBACK_METRICS) {
    if (
      (await loadHealthPreference<boolean>(
        account.key(metric.preferenceKey),
        'permission'
      )) === true
    ) {
      write.push(
        ...(writebackMetricPermissions(metric) as PermissionRequest[])
      );
    }
  }

  account.check();
  return [...read, ...write];
};
