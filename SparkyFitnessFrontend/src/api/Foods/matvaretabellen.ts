import { createCatalogApi, type CatalogBulkImportResponse } from './catalog';

export interface TriggerMatvaretabellenBulkImportParams {
  file?: File;
  wait?: boolean;
}

export type MatvaretabellenBulkImportResponse = CatalogBulkImportResponse;

export const matvaretabellenApi = createCatalogApi('matvaretabellen');

export async function triggerMatvaretabellenBulkImport(
  params?: TriggerMatvaretabellenBulkImportParams
): Promise<MatvaretabellenBulkImportResponse> {
  if (params?.file) {
    return matvaretabellenApi.uploadFile(params.file, params.wait);
  }
  return matvaretabellenApi.startDownload(params?.wait);
}
