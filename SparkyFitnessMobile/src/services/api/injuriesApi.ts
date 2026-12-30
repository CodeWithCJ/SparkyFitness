import type {
  CreateInjuryBody,
  CreateInjuryCheckinBody,
  Injury,
  InjuryCheckin,
  InjuryDetail,
  UpdateInjuryBody,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

const SERVICE = 'Injuries API';

export const fetchInjuries = async (): Promise<Injury[]> => {
  const response = await apiFetch<{ injuries: Injury[] }>({
    endpoint: '/api/v2/injuries',
    serviceName: SERVICE,
    operation: 'fetch injuries',
  });
  return response.injuries;
};

export const fetchInjury = (id: string): Promise<InjuryDetail> =>
  apiFetch<InjuryDetail>({
    endpoint: `/api/v2/injuries/${id}`,
    serviceName: SERVICE,
    operation: 'fetch injury',
  });

export const createInjury = (body: CreateInjuryBody): Promise<Injury> =>
  apiFetch<Injury>({
    endpoint: '/api/v2/injuries',
    serviceName: SERVICE,
    operation: 'create injury',
    method: 'POST',
    body,
  });

export const updateInjury = (
  id: string,
  body: UpdateInjuryBody
): Promise<Injury> =>
  apiFetch<Injury>({
    endpoint: `/api/v2/injuries/${id}`,
    serviceName: SERVICE,
    operation: 'update injury',
    method: 'PATCH',
    body,
  });

export const deleteInjury = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/injuries/${id}`,
    serviceName: SERVICE,
    operation: 'delete injury',
    method: 'DELETE',
  });

export const deleteInjuryCheckin = (
  injuryId: string,
  checkinId: string
): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/injuries/${injuryId}/checkins/${checkinId}`,
    serviceName: SERVICE,
    operation: 'delete injury rating',
    method: 'DELETE',
  });

export const addInjuryCheckin = (
  injuryId: string,
  body: CreateInjuryCheckinBody
): Promise<InjuryCheckin> =>
  apiFetch<InjuryCheckin>({
    endpoint: `/api/v2/injuries/${injuryId}/checkins`,
    serviceName: SERVICE,
    operation: 'rate injury pain',
    method: 'POST',
    body,
  });
