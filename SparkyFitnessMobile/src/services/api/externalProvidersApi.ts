import { apiFetch } from './apiClient';
import { getCacheRow, putCacheRows } from '../../offline/cacheStore';
import {
  CACHE_COLLECTIONS,
  SINGLE_DOCUMENT_KEY,
} from '../../offline/collections';
import { withOfflineFallback } from '../../offline/withOfflineFallback';
import { ExternalProvider } from '../../types/externalProviders';

/**
 * Fetches all external providers configured on the server. The list is kept
 * on the phone, so the Quick Actions sync items still show with the server
 * away and can say they need a connection.
 */
export const fetchExternalProviders = async (): Promise<ExternalProvider[]> =>
  withOfflineFallback<ExternalProvider[]>({
    fetch: () =>
      apiFetch<ExternalProvider[]>({
        endpoint: '/api/external-providers',
        serviceName: 'External Providers API',
        operation: 'fetch external providers',
      }),
    store: (db, serverConfigId, value) =>
      putCacheRows(db, serverConfigId, CACHE_COLLECTIONS.externalProviders, [
        { key: SINGLE_DOCUMENT_KEY, payload: value },
      ]),
    read: async (db, serverConfigId) => {
      const row = await getCacheRow(
        db,
        serverConfigId,
        CACHE_COLLECTIONS.externalProviders,
        SINGLE_DOCUMENT_KEY
      );
      return row ? (row.payload as ExternalProvider[]) : null;
    },
  });
