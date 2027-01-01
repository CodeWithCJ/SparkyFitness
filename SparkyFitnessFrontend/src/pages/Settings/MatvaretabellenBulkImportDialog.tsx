import { Download } from 'lucide-react';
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
      onStartImport={(file) => startImport(file ? { file } : undefined)}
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
          'No Matvaretabellen edition has been imported on this instance yet. Start Import downloads the current one from matvaretabellen.no, or upload a ZIP archive below.'
        ),
        upload: {
          intro: (
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {t('settings.bls.needArchive', "Don't have the file?")}
              </span>
              <a
                href="https://www.matvaretabellen.no/en/api/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
              >
                <Download className="h-3 w-3" />
                {t(
                  'settings.matvaretabellen.openApiLink',
                  'Matvaretabellen API Files'
                )}
              </a>
            </div>
          ),
          fileLabel: t(
            'settings.matvaretabellen.zipFileLabel',
            'Matvaretabellen ZIP archive'
          ),
          help: t(
            'settings.matvaretabellen.uploadHelp',
            'Upload a ZIP containing foods-nb.json, foods-en.json, nutrients-nb.json, and nutrients-en.json.'
          ),
        },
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
