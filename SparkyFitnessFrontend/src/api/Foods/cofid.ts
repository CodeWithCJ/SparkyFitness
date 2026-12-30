import { createCatalogApi, type CatalogBulkImportResponse } from './catalog';

export interface TriggerCofidBulkImportParams {
  file?: File;
  wait?: boolean;
}

export type CofidBulkImportResponse = CatalogBulkImportResponse;

const cofidApi = createCatalogApi('cofid');

export const fetchCofidStatus = cofidApi.fetchStatus;
export const deleteCofidCatalog = cofidApi.deleteCatalog;

export async function triggerCofidBulkImport(
  params?: TriggerCofidBulkImportParams
): Promise<CofidBulkImportResponse> {
  if (params?.file) return cofidApi.uploadFile(params.file, params.wait);
  return cofidApi.startDownload(params?.wait);
}
