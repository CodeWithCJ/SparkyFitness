import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import {
  useOpenNutritionStatusQuery,
  useOpenNutritionBulkImportMutation,
  useDeleteOpenNutritionCatalogMutation,
} from '@/hooks/Foods/useOpenNutrition';
import { CatalogBulkImportDialog } from './CatalogBulkImportDialog';
import { OpenNutritionCredit } from './OpenNutritionCredit';

interface OpenNutritionBulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function OpenNutritionBulkImportDialog({
  open,
  onOpenChange,
}: OpenNutritionBulkImportDialogProps) {
  const { t } = useTranslation();
  const { data } = useOpenNutritionStatusQuery();
  const { mutate: startImport, isPending: isStartingImport } =
    useOpenNutritionBulkImportMutation();
  const { mutate: deleteCatalog, isPending: isDeletingCatalog } =
    useDeleteOpenNutritionCatalogMutation();

  return (
    <CatalogBulkImportDialog
      open={open}
      onOpenChange={onOpenChange}
      data={data}
      idPrefix="opennutrition"
      hasOfficialDownload
      uploadAccept=".zip,.tsv,application/zip"
      onStartImport={(file) => startImport(file ? { file } : {})}
      isStartingImport={isStartingImport}
      onDeleteCatalog={deleteCatalog}
      isDeletingCatalog={isDeletingCatalog}
      texts={{
        title: t(
          'settings.opennutrition.dialogTitle',
          'OpenNutrition Bulk Import'
        ),
        description: t(
          'settings.opennutrition.dialogDescription',
          'Import or update the OpenNutrition food catalog on this instance so it can be searched like any other food provider.'
        ),
        noCatalog: t(
          'settings.opennutrition.noCatalog',
          'No OpenNutrition dataset has been imported on this instance yet. Start Import downloads the official dataset archive, or upload the ZIP/TSV file below.'
        ),
        upload: {
          intro: (
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {t('settings.bls.needArchive', "Don't have the file?")}
              </span>
              <a
                href="https://downloads.opennutrition.app/opennutrition-dataset-2025.1.zip"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
              >
                <Download className="h-3 w-3" />
                {t(
                  'settings.opennutrition.downloadFileLink',
                  'Download Official OpenNutrition ZIP (60 MB)'
                )}
              </a>
            </div>
          ),
          fileLabel: t(
            'settings.opennutrition.archiveFileLabel',
            'OpenNutrition ZIP or TSV file'
          ),
          help: t(
            'settings.opennutrition.uploadHelp',
            'Select the official OpenNutrition dataset ZIP archive or opennutrition_foods.tsv file.'
          ),
        },
        licenceNotice: <OpenNutritionCredit />,
        clearCatalog: t(
          'settings.opennutrition.clearCatalog',
          'Delete Catalog'
        ),
        confirmDeleteTitle: t(
          'settings.opennutrition.confirmDeleteTitle',
          'Delete the OpenNutrition catalog?'
        ),
        confirmDeleteDescription: t(
          'settings.opennutrition.confirmDeleteDesc',
          'This removes the imported OpenNutrition dataset from this instance. Foods already logged in diaries are kept as snapshots.'
        ),
      }}
    />
  );
}
