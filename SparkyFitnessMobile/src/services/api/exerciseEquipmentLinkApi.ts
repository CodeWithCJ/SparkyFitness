import { apiFetch } from './apiClient';
import { ApiError } from './errors';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import type {
  ExerciseEquipmentLink,
  GetExerciseEquipmentLinksResponse,
  SetExerciseEquipmentLinkBody,
} from '@workspace/shared';

const SERVICE = 'Exercise Equipment Link API';
const ENDPOINT = '/api/v2/exercise-equipment-links';

/** A server older than the links answers 404: no links then. */
const fetchFromServer =
  async (): Promise<GetExerciseEquipmentLinksResponse> => {
    try {
      return await apiFetch<GetExerciseEquipmentLinksResponse>({
        endpoint: ENDPOINT,
        serviceName: SERVICE,
        operation: 'fetch exercise equipment links',
      });
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 404) {
        return { links: [] };
      }
      throw error;
    }
  };

/** The bar or plate-loaded machine each exercise uses, kept for offline use. */
export const fetchExerciseEquipmentLinks =
  (): Promise<GetExerciseEquipmentLinksResponse> =>
    withOfflineFallback<GetExerciseEquipmentLinksResponse>({
      fetch: fetchFromServer,
      store: (db, serverConfigId, value) =>
        putCacheRows(
          db,
          serverConfigId,
          CACHE_COLLECTIONS.exerciseEquipmentLinks,
          [{ key: SINGLE_DOCUMENT_KEY, payload: value }]
        ),
      read: async (db, serverConfigId) => {
        const row = await getCacheRow(
          db,
          serverConfigId,
          CACHE_COLLECTIONS.exerciseEquipmentLinks,
          SINGLE_DOCUMENT_KEY
        );
        return row ? (row.payload as GetExerciseEquipmentLinksResponse) : null;
      },
    });

export const setExerciseEquipmentLink = (
  exerciseId: string,
  body: SetExerciseEquipmentLinkBody
): Promise<ExerciseEquipmentLink> =>
  apiFetch<ExerciseEquipmentLink>({
    endpoint: `${ENDPOINT}/${encodeURIComponent(exerciseId)}`,
    method: 'PUT',
    body,
    serviceName: SERVICE,
    operation: 'save exercise equipment link',
  });

/** Clearing a link that is already gone (404) is not an error. */
export const clearExerciseEquipmentLink = async (
  exerciseId: string
): Promise<void> => {
  try {
    await apiFetch({
      endpoint: `${ENDPOINT}/${encodeURIComponent(exerciseId)}`,
      method: 'DELETE',
      serviceName: SERVICE,
      operation: 'clear exercise equipment link',
    });
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404) return;
    throw error;
  }
};
