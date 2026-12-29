import { useTranslation } from 'react-i18next';
import {
  useMatvaretabellenStatusQuery,
  useMatvaretabellenBulkImportMutation,
  useDeleteMatvaretabellenCatalogMutation,
} from '@/hooks/Foods/useMatvaretabellen';
import { CatalogBulkImportDialog } from './CatalogBulkImportDialog';
import { MatvaretabellenCredit } from './MatvaretabellenCredit';

interface MatvaretabellenBulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function MatvaretabellenBulkImportDialog({
  open,
  onOpenChange,
}: MatvaretabellenBulkImportDialogProps) {
  const { t } = useTranslation();
  const { data } = useMatvaretabellenStatusQuery();
  const { mutate: startImport, isPending: isStartingImport } =
    useMatvaretabellenBulkImportMutation();
  const { mutate: deleteCatalog, isPending: isDeletingCatalog } =
    useDeleteMatvaretabellenCatalogMutation();

  return (
    <CatalogBulkImportDialog
      open={open}
      onOpenChange={onOpenChange}
      data={data}
      idPrefix="matvaretabellen"
      hasOfficialDownload
      onStartImport={() => startImport()}
      isStartingImport={isStartingImport}
      onDeleteCatalog={deleteCatalog}
      isDeletingCatalog={isDeletingCatalog}
      texts={{
        title: t(
          'settings.matvaretabellen.dialogTitle',
          'Norwegian Food Database (Matvaretabellen) Import'
        ),
        description: t(
          'settings.matvaretabellen.dialogDescription',
          'Import or update the Matvaretabellen food catalog on this instance so it can be searched like any other food provider.'
        ),
        noCatalog: t(
          'settings.matvaretabellen.noCatalog',
          'No Matvaretabellen edition has been imported on this instance yet. Start Import downloads the current one from matvaretabellen.no.'
        ),
        licenceNotice: (
          <MatvaretabellenCredit version={data?.catalog?.version} />
        ),
        clearCatalog: t(
          'settings.matvaretabellen.clearCatalog',
          'Delete Catalog'
        ),
        confirmDeleteTitle: t(
          'settings.matvaretabellen.confirmDeleteTitle',
          'Delete the Matvaretabellen catalog?'
        ),
        confirmDeleteDescription: t(
          'settings.matvaretabellen.confirmDeleteDesc',
          'This removes the imported Matvaretabellen edition from this instance. Foods already logged in diaries are kept as snapshots.'
        ),
      }}
    />
  );
}
