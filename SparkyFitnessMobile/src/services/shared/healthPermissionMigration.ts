import { addLog } from '../LogService';
import type {
  PermissionRequest,
  HealthMetricStates,
} from '../../types/healthRecords';

const REQUIRED_HEALTH_PERMISSION_VERSION = 5;
const REQUIRED_HEALTH_PERMISSION_VERSION_KEY = 'healthPermissionsVersion';

type PermissionedMetric = {
  stateKey: string;
  permissions: PermissionRequest[];
  optionalPermissions?: PermissionRequest[];
};

interface MigrateEnabledMetricPermissionsParams {
  healthMetricStates: HealthMetricStates;
  metrics: PermissionedMetric[];
  loadHealthPreference: <T>(key: string) => Promise<T | null>;
  saveHealthPreference: <T>(key: string, value: T) => Promise<void>;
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

export const migrateEnabledMetricPermissionsIfNeeded = async ({
  healthMetricStates,
  metrics,
  loadHealthPreference,
  saveHealthPreference,
  requestHealthPermissions,
  requestGrantedHealthPermissions,
  logTag,
  extraPermissions = [],
  requiredExtraPermissions,
}: MigrateEnabledMetricPermissionsParams): Promise<boolean> => {
  const storedVersion = await loadHealthPreference<number>(
    REQUIRED_HEALTH_PERMISSION_VERSION_KEY
  );
  if (storedVersion === REQUIRED_HEALTH_PERMISSION_VERSION) {
    return true;
  }

  const enabledMetrics = metrics.filter(
    (metric) => healthMetricStates[metric.stateKey]
  );
  const enabledPermissions = [
    ...enabledMetrics.flatMap((m) => [
      ...m.permissions,
      ...(m.optionalPermissions ?? []),
    ]),
    ...extraPermissions,
  ];

  if (enabledPermissions.length === 0) {
    await saveHealthPreference(
      REQUIRED_HEALTH_PERMISSION_VERSION_KEY,
      REQUIRED_HEALTH_PERMISSION_VERSION
    );
    return true;
  }

  try {
    let granted: boolean;
    if (requestGrantedHealthPermissions) {
      const requiredPermissions = [
        ...enabledMetrics.flatMap((m) => m.permissions),
        ...(requiredExtraPermissions ?? extraPermissions),
      ];
      const grantedPermissions =
        await requestGrantedHealthPermissions(enabledPermissions);
      granted = requiredPermissions.every((required) =>
        grantedPermissions.some(
          (g) =>
            g.recordType === required.recordType &&
            g.accessType === required.accessType
        )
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

    await saveHealthPreference(
      REQUIRED_HEALTH_PERMISSION_VERSION_KEY,
      REQUIRED_HEALTH_PERMISSION_VERSION
    );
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
