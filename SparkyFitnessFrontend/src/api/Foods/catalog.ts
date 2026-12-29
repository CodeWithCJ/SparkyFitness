import { apiCall } from '../api';
import type {
  CatalogBulkImportCompletedResponse,
  CatalogBulkImportStartedResponse,
  CatalogDeleteResponse,
  CatalogStatusResponse,
} from '@workspace/shared';

// The 202 answer wraps the started import's status next to a message; with
// ?wait=true the server instead answers once the import finished, spreading
// the final status next to the message. Both shapes are the shared contracts.
export type CatalogBulkImportResponse =
  CatalogBulkImportStartedResponse | CatalogBulkImportCompletedResponse;

/** The admin calls of one mass-imported food catalog (/foods/<source>). */
export function createCatalogApi(source: string) {
  const base = `/foods/${source}`;
  return {
    importUrl: (wait?: boolean) =>
      `${base}/bulk-import${wait ? '?wait=true' : ''}`,

    fetchStatus: (): Promise<CatalogStatusResponse> =>
      apiCall<CatalogStatusResponse>(`${base}/status`, { method: 'GET' }),

    /** The server downloads the published data itself; there is no file. */
    startDownload: (wait?: boolean): Promise<CatalogBulkImportResponse> =>
      apiCall(`${base}/bulk-import${wait ? '?wait=true' : ''}`, {
        method: 'POST',
        body: {},
      }),

    uploadFile: (
      file: File,
      wait?: boolean
    ): Promise<CatalogBulkImportResponse> => {
      const formData = new FormData();
      formData.append('file', file);
      return apiCall(`${base}/bulk-import${wait ? '?wait=true' : ''}`, {
        method: 'POST',
        body: formData,
        isFormData: true,
      });
    },

    /**
     * Deletes the catalog. `releaseId` is the release the administrator saw
     * when the confirmation opened (status.catalog.releaseId): the server
     * refuses (409) when the live release is another one, so a stale
     * confirmation can never delete a replacement imported meanwhile.
     */
    deleteCatalog: (releaseId: string): Promise<CatalogDeleteResponse> =>
      apiCall<CatalogDeleteResponse>(
        `${base}?releaseId=${encodeURIComponent(releaseId)}`,
        { method: 'DELETE' }
      ),
  };
}
