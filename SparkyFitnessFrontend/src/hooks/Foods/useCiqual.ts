import { useTranslation } from 'react-i18next';
import {
  fetchCiqualStatus,
  triggerCiqualBulkImport,
  deleteCiqualCatalog,
  type TriggerCiqualBulkImportParams,
} from '@/api/Foods/ciqual';
import {
  useCatalogStatusQuery,
  useCatalogImportMutation,
  useCatalogDeleteMutation,
} from '@/hooks/Foods/useCatalog';

export const ciqualKeys = {
  status: ['ciqual', 'status'] as const,
};

export function useCiqualStatusQuery(options?: { enabled?: boolean }) {
  return useCatalogStatusQuery(ciqualKeys.status, fetchCiqualStatus, options);
}

export function useCiqualBulkImportMutation() {
  const { t } = useTranslation();

  return useCatalogImportMutation<TriggerCiqualBulkImportParams | undefined>(
    ciqualKeys.status,
    (params) => triggerCiqualBulkImport(params),
    {
      successTitle: t('hooks.useCiqual.import', 'Ciqual Import'),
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

export function useDeleteCiqualCatalogMutation() {
  const { t } = useTranslation();

  return useCatalogDeleteMutation(ciqualKeys.status, deleteCiqualCatalog, {
    successTitle: t('hooks.useCiqual.catalogDeleted', 'Ciqual Catalog Deleted'),
    successDescription: t(
      'hooks.useCiqual.catalogRemoved',
      'The Ciqual catalog was removed from this instance.'
    ),
    errorTitle: t('hooks.useBls.deletionError', 'Deletion Error'),
    errorFallback: t(
      'settings.bls.deleteFailed',
      'Could not delete the catalog.'
    ),
  });
}
