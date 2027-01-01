import { apiCall } from '@/api/api';
import {
  listRaceRunsResponseSchema,
  listRacesResponseSchema,
  raceSchema,
  type CreateRaceBody,
  type ListRacesResponse,
  type Race,
  type RaceRun,
  type UpdateRaceBody,
} from '@workspace/shared';

export const getRaces = async (): Promise<ListRacesResponse> =>
  listRacesResponseSchema.parse(
    await apiCall('/v2/races', { method: 'GET', suppressErrorToast: true })
  );

export const getRaceRuns = async (date: string): Promise<RaceRun[]> =>
  listRaceRunsResponseSchema.parse(
    await apiCall('/v2/races/runs', { method: 'GET', params: { date } })
  ).runs;

export const createRace = async (body: CreateRaceBody): Promise<Race> =>
  raceSchema.parse(await apiCall('/v2/races', { method: 'POST', body }));

export const updateRace = async (
  id: string,
  body: UpdateRaceBody
): Promise<Race> =>
  raceSchema.parse(await apiCall(`/v2/races/${id}`, { method: 'PATCH', body }));

export const deleteRace = async (id: string): Promise<void> => {
  await apiCall(`/v2/races/${id}`, { method: 'DELETE' });
};

export const dismissRacePrompt = async (id: string): Promise<void> => {
  await apiCall(`/v2/races/${id}/dismiss-prompt`, { method: 'POST' });
};
