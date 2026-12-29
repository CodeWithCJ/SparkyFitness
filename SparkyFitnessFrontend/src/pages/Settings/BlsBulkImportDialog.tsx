import { useTranslation, Trans } from 'react-i18next';
import { Download } from 'lucide-react';
import {
  useBlsStatusQuery,
  useBlsBulkImportMutation,
  useDeleteBlsCatalogMutation,
} from '@/hooks/Foods/useBls';
import { CatalogBulkImportDialog } from './CatalogBulkImportDialog';

interface BlsBulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function BlsBulkImportDialog({
  open,
  onOpenChange,
}: BlsBulkImportDialogProps) {
  const { t } = useTranslation();
  const { data } = useBlsStatusQuery();
  const { mutate: startImport, isPending: isStartingImport } =
    useBlsBulkImportMutation();
  const { mutate: deleteCatalog, isPending: isDeletingCatalog } =
    useDeleteBlsCatalogMutation();

  return (
    <CatalogBulkImportDialog
      open={open}
      onOpenChange={onOpenChange}
      data={data}
      idPrefix="bls"
      hasOfficialDownload
      onStartImport={(file) => startImport(file ? { file } : {})}
      isStartingImport={isStartingImport}
      onDeleteCatalog={deleteCatalog}
      isDeletingCatalog={isDeletingCatalog}
      texts={{
        title: t(
          'settings.bls.dialogTitle',
          'German Nutrient Database (BLS) Bulk Import'
        ),
        description: t(
          'settings.bls.dialogDescription',
          'Import or update the German Nutrient Database (BLS) food catalog on this instance so it can be searched like any other food provider.'
        ),
        noCatalog: t(
          'settings.bls.noCatalog',
          'No BLS release has been imported on this instance yet.'
        ),
        upload: {
          intro: (
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {t('settings.bls.needArchive', "Don't have the file?")}
              </span>
              <a
                href="https://blsdb.de/assets/uploads/BLS_4_0_2025_DE.zip"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
              >
                <Download className="h-3 w-3" />
                {t(
                  'settings.bls.downloadArchiveLink',
                  'Download Official BLS ZIP (14 MB)'
                )}
              </a>
            </div>
          ),
          fileLabel: t('settings.bls.zipFileLabel', 'BLS ZIP archive'),
          help: t(
            'settings.bls.uploadHelp',
            'Select a BLS ZIP archive downloaded from blsdb.de.'
          ),
        },
        licenceNotice: (
          <Trans
            i18nKey="settings.bls.licenceNotice"
            defaults="Food data from the Max Rubner-Institut (Bundeslebensmittelschlüssel, BLS), licensed under <1>Creative Commons Attribution 4.0 (CC BY 4.0)</1>."
            components={{
              1: (
                <a
                  href="https://creativecommons.org/licenses/by/4.0/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:underline font-medium"
                />
              ),
            }}
          />
        ),
        clearCatalog: t('settings.bls.clearCatalog', 'Delete BLS Catalog'),
        confirmDeleteTitle: t(
          'settings.bls.confirmDeleteTitle',
          'Delete the BLS catalog?'
        ),
        confirmDeleteDescription: t(
          'settings.bls.confirmDeleteDesc',
          'This removes the imported BLS release from this instance. Foods already logged in diaries are kept as snapshots.'
        ),
      }}
    />
  );
}
