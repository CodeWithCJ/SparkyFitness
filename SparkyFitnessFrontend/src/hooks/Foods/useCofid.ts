import { useTranslation } from 'react-i18next';
import {
  fetchCofidStatus,
  triggerCofidBulkImport,
  deleteCofidCatalog,
  type TriggerCofidBulkImportParams,
} from '@/api/Foods/cofid';
import {
  useCatalogStatusQuery,
  useCatalogImportMutation,
  useCatalogDeleteMutation,
} from '@/hooks/Foods/useCatalog';

export const cofidKeys = {
  status: ['cofid', 'status'] as const,
};

export function useCofidStatusQuery(options?: { enabled?: boolean }) {
  return useCatalogStatusQuery(cofidKeys.status, fetchCofidStatus, options);
}

export function useCofidBulkImportMutation() {
  const { t } = useTranslation();

  return useCatalogImportMutation<TriggerCofidBulkImportParams | undefined>(
    cofidKeys.status,
    (params) => triggerCofidBulkImport(params),
    {
      successTitle: t('hooks.useCofid.import', 'CoFID Import'),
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

export function useDeleteCofidCatalogMutation() {
  const { t } = useTranslation();

  return useCatalogDeleteMutation(cofidKeys.status, deleteCofidCatalog, {
    successTitle: t('hooks.useCofid.catalogDeleted', 'CoFID Catalog Deleted'),
    successDescription: t(
      'hooks.useCofid.catalogRemoved',
      'The CoFID catalog was removed from this instance.'
    ),
    errorTitle: t('hooks.useBls.deletionError', 'Deletion Error'),
    errorFallback: t(
      'settings.bls.deleteFailed',
      'Could not delete the catalog.'
    ),
  });
}
