import { useTranslation } from 'react-i18next';
import {
  fetchOpenNutritionStatus,
  triggerOpenNutritionBulkImport,
  deleteOpenNutritionCatalog,
  type TriggerOpenNutritionBulkImportParams,
} from '@/api/Foods/opennutrition';
import {
  useCatalogStatusQuery,
  useCatalogImportMutation,
  useCatalogDeleteMutation,
} from '@/hooks/Foods/useCatalog';

export const openNutritionKeys = {
  status: ['opennutrition', 'status'] as const,
};

export function useOpenNutritionStatusQuery(options?: { enabled?: boolean }) {
  return useCatalogStatusQuery(
    openNutritionKeys.status,
    fetchOpenNutritionStatus,
    options
  );
}

export function useOpenNutritionBulkImportMutation() {
  const { t } = useTranslation();

  return useCatalogImportMutation<
    TriggerOpenNutritionBulkImportParams | undefined
  >(
    openNutritionKeys.status,
    (params) => triggerOpenNutritionBulkImport(params),
    {
      successTitle: t('hooks.useOpenNutrition.import', 'OpenNutrition Import'),
      successDescription: t(
        'hooks.useBls.importStartedSuccessfully',
        'Import is running in the background. Wait for it to show as completed.'
      ),
      errorTitle: t('hooks.useBls.importError', 'Import Error'),
      errorFallback: t(
        'settings.bls.importFailedToStart',
        'Import failed to start.'
      ),
    }
  );
}

export function useDeleteOpenNutritionCatalogMutation() {
  const { t } = useTranslation();

  return useCatalogDeleteMutation(
    openNutritionKeys.status,
    deleteOpenNutritionCatalog,
    {
      successTitle: t(
        'hooks.useOpenNutrition.catalogDeleted',
        'OpenNutrition Catalog Deleted'
      ),
      successDescription: t(
        'hooks.useOpenNutrition.catalogRemoved',
        'The OpenNutrition catalog was removed from this instance.'
      ),
      errorTitle: t('hooks.useBls.deletionError', 'Deletion Error'),
      errorFallback: t(
        'settings.bls.deleteFailed',
        'Failed to delete the catalog.'
      ),
    }
  );
}
