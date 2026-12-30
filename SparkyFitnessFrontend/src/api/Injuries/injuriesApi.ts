import { apiCall } from '@/api/api';
import type {
  CreateInjuryBody,
  CreateInjuryCheckinBody,
  Injury,
  InjuryCheckin,
  InjuryDetail,
  UpdateInjuryBody,
} from '@workspace/shared';

export const listInjuries = async (): Promise<Injury[]> => {
  const response: { injuries: Injury[] } = await apiCall('/v2/injuries', {
    method: 'GET',
  });
  return response.injuries;
};

export const getInjury = (id: string): Promise<InjuryDetail> =>
  apiCall(`/v2/injuries/${id}`, { method: 'GET' });

export const createInjury = (body: CreateInjuryBody): Promise<Injury> =>
  apiCall('/v2/injuries', { method: 'POST', body });

export const updateInjury = (
  id: string,
  body: UpdateInjuryBody
): Promise<Injury> => apiCall(`/v2/injuries/${id}`, { method: 'PATCH', body });

export const deleteInjury = (id: string): Promise<void> =>
  apiCall(`/v2/injuries/${id}`, { method: 'DELETE' });

export const addInjuryCheckin = (
  injuryId: string,
  body: CreateInjuryCheckinBody
): Promise<InjuryCheckin> =>
  apiCall(`/v2/injuries/${injuryId}/checkins`, { method: 'POST', body });

export const deleteInjuryCheckin = (
  injuryId: string,
  checkinId: string
): Promise<void> =>
  apiCall(`/v2/injuries/${injuryId}/checkins/${checkinId}`, {
    method: 'DELETE',
  });
