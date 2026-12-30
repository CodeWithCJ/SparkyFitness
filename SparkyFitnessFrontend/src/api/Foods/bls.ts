import { apiCall } from '../api';
import type { BlsBulkImportRequest } from '@workspace/shared';
import { createCatalogApi, type CatalogBulkImportResponse } from './catalog';

export interface TriggerBlsBulkImportParams {
  file?: File;
  wait?: boolean;
}

export type BlsBulkImportResponse = CatalogBulkImportResponse;

const blsApi = createCatalogApi('bls');

export const fetchBlsStatus = blsApi.fetchStatus;
export const deleteBlsCatalog = blsApi.deleteCatalog;

export async function triggerBlsBulkImport(
  params: TriggerBlsBulkImportParams
): Promise<BlsBulkImportResponse> {
  if (params.file) return blsApi.uploadFile(params.file, params.wait);

  // No file: the server downloads the official release itself. German is the only catalog
  // language the import schema accepts.
  const body: BlsBulkImportRequest = { language: 'de' };
  return apiCall(blsApi.importUrl(params.wait), {
    method: 'POST',
    body,
  });
}
