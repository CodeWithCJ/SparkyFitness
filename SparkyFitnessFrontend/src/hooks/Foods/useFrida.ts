import { useTranslation } from 'react-i18next';
import {
  fetchFridaStatus,
  triggerFridaBulkImport,
  deleteFridaCatalog,
  type TriggerFridaBulkImportParams,
} from '@/api/Foods/frida';
import {
  useCatalogStatusQuery,
  useCatalogImportMutation,
  useCatalogDeleteMutation,
} from '@/hooks/Foods/useCatalog';

export const fridaKeys = {
  status: ['frida', 'status'] as const,
};

export function useFridaStatusQuery(options?: { enabled?: boolean }) {
  return useCatalogStatusQuery(fridaKeys.status, fetchFridaStatus, options);
}

export function useFridaBulkImportMutation() {
  const { t } = useTranslation();

  return useCatalogImportMutation<TriggerFridaBulkImportParams | undefined>(
    fridaKeys.status,
    (params) => triggerFridaBulkImport(params),
    {
      successTitle: t('hooks.useFrida.import', 'Frida Import'),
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

export function useDeleteFridaCatalogMutation() {
  const { t } = useTranslation();

  return useCatalogDeleteMutation(fridaKeys.status, deleteFridaCatalog, {
    successTitle: t('hooks.useFrida.catalogDeleted', 'Frida Catalog Deleted'),
    successDescription: t(
      'hooks.useFrida.catalogRemoved',
      'The Frida catalog was removed from this instance.'
    ),
    errorTitle: t('hooks.useBls.deletionError', 'Deletion Error'),
    errorFallback: t(
      'settings.bls.deleteFailed',
      'Could not delete the catalog.'
    ),
  });
}
