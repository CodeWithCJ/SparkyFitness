import { useTranslation } from 'react-i18next';
import { fineliApi } from '@/api/Foods/fineli';
import {
  useCatalogStatusQuery,
  useCatalogImportMutation,
  useCatalogDeleteMutation,
} from '@/hooks/Foods/useCatalog';

export const fineliKeys = {
  status: ['fineli', 'status'] as const,
};

export function useFineliStatusQuery(options?: { enabled?: boolean }) {
  return useCatalogStatusQuery(
    fineliKeys.status,
    fineliApi.fetchStatus,
    options
  );
}

export function useFineliBulkImportMutation() {
  const { t } = useTranslation();

  return useCatalogImportMutation<File>(
    fineliKeys.status,
    (file) => fineliApi.uploadFile(file),
    {
      successTitle: t('hooks.useFineli.fineliImport', 'Fineli Import'),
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

export function useDeleteFineliCatalogMutation() {
  const { t } = useTranslation();

  return useCatalogDeleteMutation(fineliKeys.status, fineliApi.deleteCatalog, {
    successTitle: t('hooks.useFineli.catalogDeleted', 'Fineli Catalog Deleted'),
    successDescription: t(
      'hooks.useFineli.catalogRemoved',
      'The Fineli catalog was removed from this instance.'
    ),
    errorTitle: t('hooks.useBls.deletionError', 'Deletion Error'),
    errorFallback: t(
      'settings.bls.deleteFailed',
      'Failed to delete the catalog.'
    ),
  });
}
