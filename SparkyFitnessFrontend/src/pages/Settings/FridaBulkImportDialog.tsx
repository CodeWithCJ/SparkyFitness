import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  useFridaStatusQuery,
  useFridaBulkImportMutation,
  useDeleteFridaCatalogMutation,
} from '@/hooks/Foods/useFrida';
import { CatalogBulkImportDialog } from './CatalogBulkImportDialog';
import { FridaCredit } from './FridaCredit';

interface FridaBulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function FridaBulkImportDialog({
  open,
  onOpenChange,
}: FridaBulkImportDialogProps) {
  const { t } = useTranslation();
  const { data } = useFridaStatusQuery();
  const { mutate: startImport, isPending: isStartingImport } =
    useFridaBulkImportMutation();
  const { mutate: deleteCatalog, isPending: isDeletingCatalog } =
    useDeleteFridaCatalogMutation();

  return (
    <CatalogBulkImportDialog
      open={open}
      onOpenChange={onOpenChange}
      data={data}
      idPrefix="frida"
      hasOfficialDownload
      uploadAccept=".xlsx"
      uploadOptionLabel={t(
        'settings.cofid.uploadSource',
        'Upload local XLSX file'
      )}
      onStartImport={(file) => startImport(file ? { file } : undefined)}
      isStartingImport={isStartingImport}
      onDeleteCatalog={deleteCatalog}
      isDeletingCatalog={isDeletingCatalog}
      texts={{
        title: t(
          'settings.frida.dialogTitle',
          'Danish Food Composition Database (Frida) Import'
        ),
        description: t(
          'settings.frida.dialogDescription',
          'Import or update the DTU Frida food catalog on this instance so it can be searched like any other food provider.'
        ),
        noCatalog: t(
          'settings.frida.noCatalog',
          'No Frida version has been imported on this instance yet. Start Import downloads the dataset from DTU Data, or upload the .xlsx file below.'
        ),
        licenceNotice: <FridaCredit version={data?.catalog?.version} />,
        upload: {
          intro: (
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {t('settings.bls.needArchive', "Don't have the file?")}
              </span>
              <a
                href="https://ndownloader.figshare.com/files/65016537"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
              >
                <Download className="h-3 w-3" />
                {t(
                  'settings.frida.downloadFileLink',
                  'Download Official Frida XLSX (12.6 MB)'
                )}
              </a>
            </div>
          ),
          fileLabel: t('settings.frida.xlsxFileLabel', 'Frida XLSX dataset'),
          help: t(
            'settings.frida.uploadHelp',
            'Select the official Frida .xlsx dataset downloaded from DTU Data.'
          ),
        },
        clearCatalog: t('settings.frida.clearCatalog', 'Delete Catalog'),
        confirmDeleteTitle: t(
          'settings.frida.confirmDeleteTitle',
          'Delete the Frida catalog?'
        ),
        confirmDeleteDescription: t(
          'settings.frida.confirmDeleteDesc',
          'This removes the imported Frida version from this instance. Foods already logged in diaries are kept as snapshots.'
        ),
      }}
    />
  );
}
