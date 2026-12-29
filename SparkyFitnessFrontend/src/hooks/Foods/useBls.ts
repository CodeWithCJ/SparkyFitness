import { useTranslation } from 'react-i18next';
import {
  fetchBlsStatus,
  triggerBlsBulkImport,
  deleteBlsCatalog,
  type TriggerBlsBulkImportParams,
} from '@/api/Foods/bls';
import {
  useCatalogStatusQuery,
  useCatalogImportMutation,
  useCatalogDeleteMutation,
} from '@/hooks/Foods/useCatalog';

export const blsKeys = {
  status: ['bls', 'status'] as const,
};

export function useBlsStatusQuery(options?: { enabled?: boolean }) {
  return useCatalogStatusQuery(blsKeys.status, fetchBlsStatus, options);
}

export function useBlsBulkImportMutation() {
  const { t } = useTranslation();

  return useCatalogImportMutation<TriggerBlsBulkImportParams>(
    blsKeys.status,
    triggerBlsBulkImport,
    {
      successTitle: t('hooks.useBls.blsImport', 'BLS Import'),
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

export function useDeleteBlsCatalogMutation() {
  const { t } = useTranslation();

  return useCatalogDeleteMutation(blsKeys.status, deleteBlsCatalog, {
    successTitle: t('hooks.useBls.blsCatalogDeleted', 'BLS Catalog Deleted'),
    successDescription: t(
      'hooks.useBls.catalogRemovedSuccessfully',
      'The BLS catalog was removed from this instance.'
    ),
    errorTitle: t('hooks.useBls.deletionError', 'Deletion Error'),
    errorFallback: t(
      'settings.bls.deleteFailed',
      'Failed to delete the catalog.'
    ),
  });
}
