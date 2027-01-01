import type { HealthMetric, HealthMetricPermission } from '../HealthMetrics';
import type { PermissionRequest } from '../types/healthRecords';

/** A preview can use total minus basal energy without a direct active-energy grant. */
export const canDeriveActiveCalories = (
  readable: ReadonlySet<string>
): boolean =>
  readable.has('TotalCaloriesBurned') && readable.has('BasalMetabolicRate');

/**
 * Every permission a read metric asks for when prompted: its required
 * `permissions` followed by any `optionalPermissions`.
 */
export function healthMetricPermissions(
  metric: Pick<HealthMetric, 'permissions' | 'optionalPermissions'>
): HealthMetricPermission[] {
  return [...metric.permissions, ...(metric.optionalPermissions ?? [])];
}

/**
 * The required permissions a read metric cannot work without that are missing
 * from what was granted. Turning the metric on succeeds when this is empty,
 * even if an optional permission (or another metric's permission) was declined.
 */
export function missingRequiredHealthMetricPermissions(
  metric: Pick<HealthMetric, 'permissions'>,
  granted: readonly { accessType?: string; recordType?: string }[]
): HealthMetricPermission[] {
  return metric.permissions.filter(
    (required) =>
      !granted.some(
        (g) =>
          g.accessType === required.accessType &&
          g.recordType === required.recordType
      )
  );
}

/**
 * The state keys of the metrics whose own required permissions were all
 * granted. Lets "Enable All" keep what the platform granted instead of turning
 * every metric off because one permission (declined, or not supported by this
 * Health Connect) was not granted.
 */
export function metricsCoveredByGrant(
  metrics: HealthMetric[],
  granted: PermissionRequest[]
): Set<string> {
  return new Set(
    metrics
      .filter(
        (metric) =>
          missingRequiredHealthMetricPermissions(metric, granted).length === 0
      )
      .map((metric) => metric.stateKey)
  );
}
