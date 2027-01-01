import { createCatalogApi, type CatalogBulkImportResponse } from './catalog';

export interface TriggerAusnutBulkImportParams {
  file?: File;
  wait?: boolean;
}

export type AusnutBulkImportResponse = CatalogBulkImportResponse;

const ausnutApi = createCatalogApi('ausnut');

export const fetchAusnutStatus = ausnutApi.fetchStatus;
export const deleteAusnutCatalog = ausnutApi.deleteCatalog;

export async function triggerAusnutBulkImport(
  params?: TriggerAusnutBulkImportParams
): Promise<AusnutBulkImportResponse> {
  if (params?.file) return ausnutApi.uploadFile(params.file, params.wait);
  return ausnutApi.startDownload(params?.wait);
}
