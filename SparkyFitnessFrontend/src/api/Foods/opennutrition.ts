import { createCatalogApi, type CatalogBulkImportResponse } from './catalog';

export interface TriggerOpenNutritionBulkImportParams {
  file?: File;
  wait?: boolean;
}

export type OpenNutritionBulkImportResponse = CatalogBulkImportResponse;

const openNutritionApi = createCatalogApi('opennutrition');

export const fetchOpenNutritionStatus = openNutritionApi.fetchStatus;
export const deleteOpenNutritionCatalog = openNutritionApi.deleteCatalog;

export async function triggerOpenNutritionBulkImport(
  params?: TriggerOpenNutritionBulkImportParams
): Promise<OpenNutritionBulkImportResponse> {
  if (params?.file) {
    return openNutritionApi.uploadFile(params.file, params.wait);
  }
  return openNutritionApi.startDownload(params?.wait);
}
