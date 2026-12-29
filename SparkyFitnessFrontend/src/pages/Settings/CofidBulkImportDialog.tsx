import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  useCofidStatusQuery,
  useCofidBulkImportMutation,
  useDeleteCofidCatalogMutation,
} from '@/hooks/Foods/useCofid';
import { CatalogBulkImportDialog } from './CatalogBulkImportDialog';
import { CofidCredit } from './CofidCredit';

interface CofidBulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CofidBulkImportDialog({
  open,
  onOpenChange,
}: CofidBulkImportDialogProps) {
  const { t } = useTranslation();
  const { data } = useCofidStatusQuery();
  const { mutate: startImport, isPending: isStartingImport } =
    useCofidBulkImportMutation();
  const { mutate: deleteCatalog, isPending: isDeletingCatalog } =
    useDeleteCofidCatalogMutation();

  return (
    <CatalogBulkImportDialog
      open={open}
      onOpenChange={onOpenChange}
      data={data}
      idPrefix="cofid"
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
          'settings.cofid.dialogTitle',
          'UK Composition of Foods (CoFID) Import'
        ),
        description: t(
          'settings.cofid.dialogDescription',
          'Import or update the UK CoFID food catalog on this instance so it can be searched like any other food provider.'
        ),
        noCatalog: t(
          'settings.cofid.noCatalog',
          'No CoFID edition has been imported on this instance yet. Start Import downloads the current workbook from GOV.UK, or upload the .xlsx file below.'
        ),
        licenceNotice: <CofidCredit version={data?.catalog?.version} />,
        upload: {
          intro: (
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {t('settings.bls.needArchive', "Don't have the file?")}
              </span>
              <a
                href="https://assets.publishing.service.gov.uk/media/60538b91e90e07527df82ae4/McCance_Widdowsons_Composition_of_Foods_Integrated_Dataset_2021..xlsx"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
              >
                <Download className="h-3 w-3" />
                {t(
                  'settings.cofid.downloadFileLink',
                  'Download Official CoFID XLSX (4.6 MB)'
                )}
              </a>
            </div>
          ),
          fileLabel: t('settings.cofid.xlsxFileLabel', 'CoFID XLSX workbook'),
          help: t(
            'settings.cofid.uploadHelp',
            'Select the official CoFID .xlsx workbook downloaded from GOV.UK.'
          ),
        },
        clearCatalog: t('settings.cofid.clearCatalog', 'Delete Catalog'),
        confirmDeleteTitle: t(
          'settings.cofid.confirmDeleteTitle',
          'Delete the CoFID catalog?'
        ),
        confirmDeleteDescription: t(
          'settings.cofid.confirmDeleteDesc',
          'This removes the imported CoFID edition from this instance. Foods already logged in diaries are kept as snapshots.'
        ),
      }}
    />
  );
}
