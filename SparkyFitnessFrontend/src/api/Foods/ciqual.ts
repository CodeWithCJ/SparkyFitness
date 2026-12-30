import { createCatalogApi, type CatalogBulkImportResponse } from './catalog';

export interface TriggerCiqualBulkImportParams {
  file?: File;
  wait?: boolean;
}

export type CiqualBulkImportResponse = CatalogBulkImportResponse;

const ciqualApi = createCatalogApi('ciqual');

export const fetchCiqualStatus = ciqualApi.fetchStatus;
export const deleteCiqualCatalog = ciqualApi.deleteCatalog;

export async function triggerCiqualBulkImport(
  params?: TriggerCiqualBulkImportParams
): Promise<CiqualBulkImportResponse> {
  if (params?.file) return ciqualApi.uploadFile(params.file, params.wait);
  return ciqualApi.startDownload(params?.wait);
}
