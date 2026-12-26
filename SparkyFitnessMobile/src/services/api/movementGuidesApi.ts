import { apiFetch } from './apiClient';
import type { ServerConfig } from '../storage';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import type {
  MovementGuideListResponse,
  MovementGuideResponse,
  SaveMovementGuideBody,
} from '@workspace/shared';

const SERVICE = 'Movement Guide API';

export const fetchMovementGuides = (): Promise<MovementGuideListResponse> =>
  withOfflineFallback<MovementGuideListResponse>({
    fetch: () =>
      apiFetch<MovementGuideListResponse>({
        endpoint: '/api/v2/exercise-movement-guides',
        serviceName: SERVICE,
        operation: 'fetch movement guides',
      }),
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.movementGuides, [
        { key: SINGLE_DOCUMENT_KEY, payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.movementGuides,
        SINGLE_DOCUMENT_KEY
      );
      return row ? (row.payload as MovementGuideListResponse) : null;
    },
  });

export const saveMovementGuide = (
  body: SaveMovementGuideBody,
  serverConfig?: ServerConfig
): Promise<MovementGuideResponse> =>
  apiFetch<MovementGuideResponse>({
    endpoint: '/api/v2/exercise-movement-guides',
    method: 'PUT',
    body,
    serverConfig,
    serviceName: SERVICE,
    operation: 'save movement guide',
  });

export const deleteMovementGuide = (id: string): Promise<void> =>
  apiFetch<void>({
    endpoint: `/api/v2/exercise-movement-guides/${id}`,
    method: 'DELETE',
    serviceName: SERVICE,
    operation: 'delete movement guide',
  });
