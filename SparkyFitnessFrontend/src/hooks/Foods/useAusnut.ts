import { useTranslation } from 'react-i18next';
import {
  fetchAusnutStatus,
  triggerAusnutBulkImport,
  deleteAusnutCatalog,
  type TriggerAusnutBulkImportParams,
} from '@/api/Foods/ausnut';
import {
  useCatalogStatusQuery,
  useCatalogImportMutation,
  useCatalogDeleteMutation,
} from '@/hooks/Foods/useCatalog';

export const ausnutKeys = {
  status: ['ausnut', 'status'] as const,
};

export function useAusnutStatusQuery(options?: { enabled?: boolean }) {
  return useCatalogStatusQuery(ausnutKeys.status, fetchAusnutStatus, options);
}

export function useAusnutBulkImportMutation() {
  const { t } = useTranslation();

  return useCatalogImportMutation<TriggerAusnutBulkImportParams | undefined>(
    ausnutKeys.status,
    (params) => triggerAusnutBulkImport(params),
    {
      successTitle: t('hooks.useAusnut.import', 'AUSNUT Import'),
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

export function useDeleteAusnutCatalogMutation() {
  const { t } = useTranslation();

  return useCatalogDeleteMutation(ausnutKeys.status, deleteAusnutCatalog, {
    successTitle: t('hooks.useAusnut.catalogDeleted', 'AUSNUT Catalog Deleted'),
    successDescription: t(
      'hooks.useAusnut.catalogRemoved',
      'The AUSNUT catalog was removed from this instance.'
    ),
    errorTitle: t('hooks.useBls.deletionError', 'Deletion Error'),
    errorFallback: t(
      'settings.bls.deleteFailed',
      'Could not delete the catalog.'
    ),
  });
}
