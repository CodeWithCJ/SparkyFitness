import { createCatalogApi, type CatalogBulkImportResponse } from './catalog';

export interface TriggerFridaBulkImportParams {
  file?: File;
  wait?: boolean;
}

export type FridaBulkImportResponse = CatalogBulkImportResponse;

const fridaApi = createCatalogApi('frida');

export const fetchFridaStatus = fridaApi.fetchStatus;
export const deleteFridaCatalog = fridaApi.deleteCatalog;

export async function triggerFridaBulkImport(
  params?: TriggerFridaBulkImportParams
): Promise<FridaBulkImportResponse> {
  if (params?.file) return fridaApi.uploadFile(params.file, params.wait);
  return fridaApi.startDownload(params?.wait);
}
