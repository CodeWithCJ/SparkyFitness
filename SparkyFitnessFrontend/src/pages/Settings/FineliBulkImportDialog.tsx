import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import {
  useFineliStatusQuery,
  useFineliBulkImportMutation,
  useDeleteFineliCatalogMutation,
} from '@/hooks/Foods/useFineli';
import { Button } from '@/components/ui/button';
import { CatalogBulkImportDialog } from './CatalogBulkImportDialog';
import { FineliCredit } from './FineliCredit';

const FINELI_OPEN_DATA_URL = 'https://fineli.fi/fineli/en/avoin-data';

interface FineliBulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function FineliBulkImportDialog({
  open,
  onOpenChange,
}: FineliBulkImportDialogProps) {
  const { t } = useTranslation();
  const { data } = useFineliStatusQuery();
  const { mutate: startImport, isPending: isStartingImport } =
    useFineliBulkImportMutation();
  const { mutate: deleteCatalog, isPending: isDeletingCatalog } =
    useDeleteFineliCatalogMutation();

  return (
    <CatalogBulkImportDialog
      open={open}
      onOpenChange={onOpenChange}
      data={data}
      idPrefix="fineli"
      onStartImport={(file) => {
        if (file) startImport(file);
      }}
      isStartingImport={isStartingImport}
      onDeleteCatalog={deleteCatalog}
      isDeletingCatalog={isDeletingCatalog}
      texts={{
        title: t(
          'settings.fineli.dialogTitle',
          'Finnish Food Database (Fineli) Import'
        ),
        description: t(
          'settings.fineli.dialogDescription',
          'Import or update the Fineli food catalog on this instance so it can be searched like any other food provider.'
        ),
        noCatalog: t(
          'settings.fineli.noCatalog',
          'No Fineli release has been imported on this instance yet.'
        ),
        upload: {
          intro: (
            <div className="space-y-2 text-xs text-muted-foreground">
              <ol className="list-decimal space-y-1 pl-4">
                <li>
                  {t(
                    'settings.fineli.stepOpen',
                    'Open the Fineli open data page.'
                  )}
                </li>
                <li>
                  {t(
                    'settings.fineli.stepDownload',
                    "Download Basic package 2 (ZIP, 1.9 MB). Don't unpack it."
                  )}
                </li>
                <li>
                  {t('settings.fineli.stepUpload', 'Upload the ZIP here.')}
                </li>
              </ol>
              <Button asChild variant="outline" size="sm">
                <a
                  href={FINELI_OPEN_DATA_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                  {t('settings.fineli.openWebsite', 'Open Fineli website')}
                </a>
              </Button>
            </div>
          ),
          fileLabel: t('settings.fineli.zipFileLabel', 'Fineli ZIP archive'),
          help: t(
            'settings.fineli.uploadHelp',
            'Basic package 1 also works, but has 19 fewer nutrients: importing it over package 2 removes them from the catalog.'
          ),
        },
        licenceNotice: <FineliCredit version={data?.catalog?.version} />,
        clearCatalog: t(
          'settings.fineli.clearCatalog',
          'Delete Fineli Catalog'
        ),
        confirmDeleteTitle: t(
          'settings.fineli.confirmDeleteTitle',
          'Delete the Fineli catalog?'
        ),
        confirmDeleteDescription: t(
          'settings.fineli.confirmDeleteDesc',
          'This removes the imported Fineli release from this instance. Foods already logged in diaries are kept as snapshots.'
        ),
      }}
    />
  );
}
