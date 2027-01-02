import { useTranslation } from 'react-i18next';
import {
  matvaretabellenApi,
  triggerMatvaretabellenBulkImport,
  type TriggerMatvaretabellenBulkImportParams,
} from '@/api/Foods/matvaretabellen';
import {
  useCatalogStatusQuery,
  useCatalogImportMutation,
  useCatalogDeleteMutation,
} from '@/hooks/Foods/useCatalog';

export const matvaretabellenKeys = {
  status: ['matvaretabellen', 'status'] as const,
};

export function useMatvaretabellenStatusQuery(options?: { enabled?: boolean }) {
  return useCatalogStatusQuery(
    matvaretabellenKeys.status,
    matvaretabellenApi.fetchStatus,
    options
  );
}

export function useMatvaretabellenBulkImportMutation() {
  const { t } = useTranslation();

  return useCatalogImportMutation<
    TriggerMatvaretabellenBulkImportParams | undefined
  >(
    matvaretabellenKeys.status,
    (params) => triggerMatvaretabellenBulkImport(params),
    {
      successTitle: t(
        'hooks.useMatvaretabellen.import',
        'Matvaretabellen Import'
      ),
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

export function useDeleteMatvaretabellenCatalogMutation() {
  const { t } = useTranslation();

  return useCatalogDeleteMutation(
    matvaretabellenKeys.status,
    matvaretabellenApi.deleteCatalog,
    {
      successTitle: t(
        'hooks.useMatvaretabellen.catalogDeleted',
        'Matvaretabellen Catalog Deleted'
      ),
      successDescription: t(
        'hooks.useMatvaretabellen.catalogRemoved',
        'The Matvaretabellen catalog was removed from this instance.'
      ),
      errorTitle: t('hooks.useBls.deletionError', 'Deletion Error'),
      errorFallback: t(
        'settings.bls.deleteFailed',
        'Failed to delete the catalog.'
      ),
    }
  );
}
