import { apiFetch } from './apiClient';
import { getActiveServerConfigId, type ServerConfig } from '../storage';
import { useAppPreferencesStore } from '../../stores/appPreferencesStore';
import { getOfflineDb } from '../../offline/db';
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

export const saveMovementGuide = async (
  body: SaveMovementGuideBody,
  serverConfig?: ServerConfig
): Promise<MovementGuideResponse> => {
  try {
    const saved = await apiFetch<MovementGuideResponse>({
      endpoint: '/api/v2/exercise-movement-guides',
      method: 'PUT',
      body,
      serverConfig,
      serviceName: SERVICE,
      operation: 'save movement guide',
    });
    if (body.guide.kind === 'camera' && body.guide.form) {
      useAppPreferencesStore.getState().setFormGuideOutdatedBanner(false);
    }
    return saved;
  } catch (error) {
    const status = (error as { statusCode?: number } | null)?.statusCode;
    if (
      status === 400 &&
      body.guide.kind === 'camera' &&
      'form' in body.guide &&
      body.guide.form !== undefined
    ) {
      const { form: _dropped, ...legacyGuide } = body.guide;
      const saved = await apiFetch<MovementGuideResponse>({
        endpoint: '/api/v2/exercise-movement-guides',
        method: 'PUT',
        body: { ...body, guide: legacyGuide },
        serverConfig,
        serviceName: SERVICE,
        operation: 'save movement guide (legacy fallback)',
      });
      useAppPreferencesStore.getState().setFormGuideOutdatedBanner(true);
      return saved;
    }
    throw error;
  }
};

// Reset deletes several guides at once, and each one rewrites the same saved list.
let cacheWrites: Promise<unknown> = Promise.resolve();

const dropCachedGuide = (id: string): Promise<void> => {
  const next = cacheWrites.then(() => removeFromCache(id));
  cacheWrites = next.catch(() => undefined);
  return next;
};

/** So a lost connection right after a delete cannot bring the guide back. */
async function removeFromCache(id: string): Promise<void> {
  const serverConfigId = await getActiveServerConfigId();
  if (!serverConfigId) return;
  const db = await getOfflineDb();
  const row = await getCacheRow(
    db,
    serverConfigId,
    CACHE_COLLECTIONS.movementGuides,
    SINGLE_DOCUMENT_KEY
  );
  if (!row) return;
  const { guides } = row.payload as MovementGuideListResponse;
  await putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.movementGuides, [
    {
      key: SINGLE_DOCUMENT_KEY,
      payload: { guides: guides.filter((guide) => guide.id !== id) },
    },
  ]);
}

export const deleteMovementGuide = async (id: string): Promise<void> => {
  await apiFetch<void>({
    endpoint: `/api/v2/exercise-movement-guides/${id}`,
    method: 'DELETE',
    serviceName: SERVICE,
    operation: 'delete movement guide',
  });
  // The server has deleted it; a failed tidy-up is not a failed delete.
  await dropCachedGuide(id).catch(() => undefined);
};
