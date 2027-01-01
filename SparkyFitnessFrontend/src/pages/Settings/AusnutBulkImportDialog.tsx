import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  useAusnutStatusQuery,
  useAusnutBulkImportMutation,
  useDeleteAusnutCatalogMutation,
} from '@/hooks/Foods/useAusnut';
import { CatalogBulkImportDialog } from './CatalogBulkImportDialog';
import { AusnutCredit } from './AusnutCredit';

interface AusnutBulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AusnutBulkImportDialog({
  open,
  onOpenChange,
}: AusnutBulkImportDialogProps) {
  const { t } = useTranslation();
  const { data } = useAusnutStatusQuery();
  const { mutate: startImport, isPending: isStartingImport } =
    useAusnutBulkImportMutation();
  const { mutate: deleteCatalog, isPending: isDeletingCatalog } =
    useDeleteAusnutCatalogMutation();

  return (
    <CatalogBulkImportDialog
      open={open}
      onOpenChange={onOpenChange}
      data={data}
      idPrefix="ausnut"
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
          'settings.ausnut.dialogTitle',
          'Australian Food and Nutrient Database (AUSNUT) Import'
        ),
        description: t(
          'settings.ausnut.dialogDescription',
          'Import or update the AUSNUT 2023 food catalog on this instance so it can be searched like any other food provider.'
        ),
        noCatalog: t(
          'settings.ausnut.noCatalog',
          'No AUSNUT edition has been imported on this instance yet. Start Import downloads the nutrient profiles and food measures from foodstandards.gov.au, or upload the profiles .xlsx file below.'
        ),
        licenceNotice: <AusnutCredit version={data?.catalog?.version} />,
        upload: {
          intro: (
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {t('settings.bls.needArchive', "Don't have the file?")}
              </span>
              <a
                href="https://www.foodstandards.gov.au/sites/default/files/2025-09/AUSNUT%202023%20-%20Food%20nutrient%20profiles.xlsx"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
              >
                <Download className="h-3 w-3" />
                {t(
                  'settings.ausnut.downloadFileLink',
                  'Download Official AUSNUT XLSX (1.5 MB)'
                )}
              </a>
            </div>
          ),
          fileLabel: t(
            'settings.ausnut.xlsxFileLabel',
            'AUSNUT Food nutrient profiles XLSX'
          ),
          help: t(
            'settings.ausnut.uploadHelp',
            'Select the official AUSNUT 2023 Food nutrient profiles .xlsx file from foodstandards.gov.au.'
          ),
        },
        clearCatalog: t('settings.ausnut.clearCatalog', 'Delete Catalog'),
        confirmDeleteTitle: t(
          'settings.ausnut.confirmDeleteTitle',
          'Delete the AUSNUT catalog?'
        ),
        confirmDeleteDescription: t(
          'settings.ausnut.confirmDeleteDesc',
          'This removes the imported AUSNUT edition from this instance. Foods already logged in diaries are kept as snapshots.'
        ),
      }}
    />
  );
}
