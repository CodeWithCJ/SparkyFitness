import { addLog } from '../LogService';
import type {
  PermissionRequest,
  HealthMetricStates,
} from '../../types/healthRecords';

// Android Health Connect permission schema version (iOS queries HealthKit
// directly via hasUnrequestedHealthPermissions). Bump whenever an already-
// enabled Android metric gains new required or optional permissions:
// - v5: re-request enabled permissions after nutrition/caffeine updates
// - v6: optional workout enrichment read permissions (BasalMetabolicRate,
//   ElevationGained, FloorsClimbed) for exerciseSession
const REQUIRED_HEALTH_PERMISSION_VERSION = 6;
const REQUIRED_HEALTH_PERMISSION_VERSION_KEY = 'healthPermissionsVersion';

type PermissionedMetric = {
  stateKey: string;
  permissions: PermissionRequest[];
  optionalPermissions?: PermissionRequest[];
};

interface MigrateEnabledMetricPermissionsParams {
  // Profile verification can be unavailable while device reads still work.
  // A read-only repair must leave the full migration pending.
  readOnly?: boolean;
  // null means selected imports are paused. Repair exports independently,
  // but leave the upgrade pending until we can check the full selection.
  healthMetricStates: HealthMetricStates | null;
  metrics: PermissionedMetric[];
  loadHealthPreference: <T>(key: string) => Promise<T | null>;
  saveHealthPreference: <T>(key: string, value: T) => Promise<void>;
  /**
   * When provided, inspects permissions currently granted by Health Connect
   * before opening the permission sheet. Installs that already hold every
   * enabled permission (for example, v5 installs without `exerciseSession`
   * enabled) quietly advance to the current version without prompting.
   */
  getGrantedHealthPermissions?: () => Promise<PermissionRequest[]>;
  requestHealthPermissions: (
    permissions: PermissionRequest[]
  ) => Promise<boolean>;
  /**
   * When provided, used to inspect the granted subset so declining optional
   * enrichment permissions (or optional writeback extras) still completes the
   * migration instead of re-prompting on every visit to SyncScreen.
   */
  requestGrantedHealthPermissions?: (
    permissions: PermissionRequest[]
  ) => Promise<PermissionRequest[]>;
  logTag: string;
  /**
   * Permissions for directions that are enabled but not covered by `metrics` — in
   * practice the write side of enabled writeback metrics.
   *
   * This pass re-requests permissions for everything already enabled. Issuing it with
   * the read direction alone would hand the authorization sheet a partial picture, and
   * the sheet is authoritative for every row it shows, so an omitted-but-enabled write
   * direction can be committed back to off. Both directions go in one request.
   */
  extraPermissions?: PermissionRequest[];
  /**
   * Required subset of `extraPermissions` (defaults to `extraPermissions` when
   * omitted). Only used together with `requestGrantedHealthPermissions`.
   */
  requiredExtraPermissions?: PermissionRequest[];
}

const hasPermission = (
  granted: readonly PermissionRequest[],
  target: PermissionRequest
): boolean =>
  granted.some(
    (item) =>
      item.recordType === target.recordType &&
      item.accessType === target.accessType
  );

export const migrateEnabledMetricPermissionsIfNeeded = async ({
  healthMetricStates,
  metrics,
  loadHealthPreference,
  saveHealthPreference,
  getGrantedHealthPermissions,
  requestHealthPermissions,
  requestGrantedHealthPermissions,
  logTag,
  readOnly = false,
  extraPermissions = [],
  requiredExtraPermissions,
}: MigrateEnabledMetricPermissionsParams): Promise<boolean> => {
  const storedVersion = await loadHealthPreference<number>(
    REQUIRED_HEALTH_PERMISSION_VERSION_KEY
  );
  if (
    typeof storedVersion === 'number' &&
    storedVersion >= REQUIRED_HEALTH_PERMISSION_VERSION
  ) {
    return true;
  }

  const markComplete = async () => {
    if (!readOnly && healthMetricStates !== null) {
      await saveHealthPreference(
        REQUIRED_HEALTH_PERMISSION_VERSION_KEY,
        REQUIRED_HEALTH_PERMISSION_VERSION
      );
    }
  };

  const enabledMetrics = metrics.filter(
    (metric) => healthMetricStates?.[metric.stateKey]
  );
  const enabledPermissions = [
    ...enabledMetrics.flatMap((m) => [
      ...m.permissions,
      ...(m.optionalPermissions ?? []),
    ]),
    ...extraPermissions,
  ];

  if (enabledPermissions.length === 0) {
    await markComplete();
    return true;
  }

  try {
    if (getGrantedHealthPermissions) {
      const alreadyGranted = await getGrantedHealthPermissions();
      const hasMissingPermission = enabledPermissions.some(
        (permission) => !hasPermission(alreadyGranted, permission)
      );
      if (!hasMissingPermission) {
        await markComplete();
        return true;
      }
    }

    let granted: boolean;
    if (requestGrantedHealthPermissions) {
      const requiredPermissions = [
        ...enabledMetrics.flatMap((m) => m.permissions),
        ...(requiredExtraPermissions ?? extraPermissions),
      ];
      const grantedPermissions =
        await requestGrantedHealthPermissions(enabledPermissions);
      granted = requiredPermissions.every((required) =>
        hasPermission(grantedPermissions, required)
      );
    } else {
      granted = await requestHealthPermissions(enabledPermissions);
    }
    if (!granted) {
      addLog(
        `${logTag} Permission migration v${REQUIRED_HEALTH_PERMISSION_VERSION} not fully granted; will retry later.`,
        'WARNING'
      );
      return false;
    }

    await markComplete();
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addLog(
      `${logTag} Failed to migrate health permissions to v${REQUIRED_HEALTH_PERMISSION_VERSION}: ${message}`,
      'ERROR'
    );
    return false;
  }
};
