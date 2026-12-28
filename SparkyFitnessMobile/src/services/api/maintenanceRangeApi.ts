import type {
  MaintenanceRangeResponse,
  MaintenanceReviewResponse,
  SetMaintenanceRangeBody,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

const ENDPOINT = '/api/onboarding/maintenance-range';
const SERVICE = 'Maintenance range API';

/** Where the weight trend stands against the maintenance range. */
export const fetchMaintenanceRange = (): Promise<MaintenanceRangeResponse> =>
  apiFetch<MaintenanceRangeResponse>({
    endpoint: ENDPOINT,
    serviceName: SERVICE,
    operation: 'fetch maintenance range',
  });

/** Saves the range (kg), or null for "I don't want one". */
export const saveMaintenanceRange = (
  body: SetMaintenanceRangeBody
): Promise<MaintenanceRangeResponse> =>
  apiFetch<MaintenanceRangeResponse>({
    endpoint: ENDPOINT,
    serviceName: SERVICE,
    operation: 'save maintenance range',
    method: 'PUT',
    body,
  });

export const dismissMaintenanceCard = (): Promise<MaintenanceRangeResponse> =>
  apiFetch<MaintenanceRangeResponse>({
    endpoint: `${ENDPOINT}/dismiss`,
    serviceName: SERVICE,
    operation: 'dismiss maintenance card',
    method: 'POST',
  });

export const fetchMaintenanceReview = (): Promise<MaintenanceReviewResponse> =>
  apiFetch<MaintenanceReviewResponse>({
    endpoint: `${ENDPOINT}/review`,
    serviceName: SERVICE,
    operation: 'fetch maintenance review',
  });
