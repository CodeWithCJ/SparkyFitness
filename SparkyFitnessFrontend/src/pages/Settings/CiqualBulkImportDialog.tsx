import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  useCiqualStatusQuery,
  useCiqualBulkImportMutation,
  useDeleteCiqualCatalogMutation,
} from '@/hooks/Foods/useCiqual';
import { CatalogBulkImportDialog } from './CatalogBulkImportDialog';
import { CiqualCredit } from './CiqualCredit';

interface CiqualBulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CiqualBulkImportDialog({
  open,
  onOpenChange,
}: CiqualBulkImportDialogProps) {
  const { t } = useTranslation();
  const { data } = useCiqualStatusQuery();
  const { mutate: startImport, isPending: isStartingImport } =
    useCiqualBulkImportMutation();
  const { mutate: deleteCatalog, isPending: isDeletingCatalog } =
    useDeleteCiqualCatalogMutation();

  return (
    <CatalogBulkImportDialog
      open={open}
      onOpenChange={onOpenChange}
      data={data}
      idPrefix="ciqual"
      hasOfficialDownload
      onStartImport={(file) => startImport(file ? { file } : undefined)}
      isStartingImport={isStartingImport}
      onDeleteCatalog={deleteCatalog}
      isDeletingCatalog={isDeletingCatalog}
      texts={{
        title: t(
          'settings.ciqual.dialogTitle',
          'French Food Composition Table (Ciqual) Import'
        ),
        description: t(
          'settings.ciqual.dialogDescription',
          'Import or update the ANSES Ciqual food catalog on this instance so it can be searched like any other food provider.'
        ),
        noCatalog: t(
          'settings.ciqual.noCatalog',
          'No Ciqual edition has been imported on this instance yet. Start Import downloads the official XML ZIP archive, or upload the XML ZIP file below.'
        ),
        licenceNotice: <CiqualCredit version={data?.catalog?.version} />,
        upload: {
          intro: (
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {t('settings.bls.needArchive', "Don't have the file?")}
              </span>
              <a
                href="https://zenodo.org/api/records/4770600/files/XML_2020_07_07.zip/content"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
              >
                <Download className="h-3 w-3" />
                {t(
                  'settings.ciqual.downloadFileLink',
                  'Download Official Ciqual XML ZIP (7.1 MB)'
                )}
              </a>
            </div>
          ),
          fileLabel: t(
            'settings.ciqual.zipFileLabel',
            'Ciqual XML ZIP archive'
          ),
          help: t(
            'settings.ciqual.uploadHelp',
            'Select a Ciqual XML ZIP archive containing alim_*.xml, const_*.xml, and compo_*.xml.'
          ),
        },
        clearCatalog: t('settings.ciqual.clearCatalog', 'Delete Catalog'),
        confirmDeleteTitle: t(
          'settings.ciqual.confirmDeleteTitle',
          'Delete the Ciqual catalog?'
        ),
        confirmDeleteDescription: t(
          'settings.ciqual.confirmDeleteDesc',
          'This removes the imported Ciqual edition from this instance. Foods already logged in diaries are kept as snapshots.'
        ),
      }}
    />
  );
}
