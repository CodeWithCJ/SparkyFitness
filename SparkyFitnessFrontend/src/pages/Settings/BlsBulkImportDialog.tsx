import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  useBlsStatusQuery,
  useBlsBulkImportMutation,
  useDeleteBlsCatalogMutation,
  useSetBlsVisibilityMutation,
} from '@/hooks/Foods/useBls';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import {
  Loader2,
  Download,
  Trash2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useTranslation, Trans } from 'react-i18next';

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
  const { mutate: setVisibility, isPending: isSettingVisibility } =
    useSetBlsVisibilityMutation();

  const [sourceType, setSourceType] = useState<'official' | 'upload'>(
    'official'
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const status = data?.import;
  const catalog = data?.catalog;
  const isRunning = status?.isRunning ?? false;
  // A streamed import only knows its row count once the stream ends, so
  // total stays 0 while it runs: show the processed count alone (no
  // "X / 0", no "0 %") until the final status arrives.
  const totalKnown = (status?.total ?? 0) > 0;

  const handleStartImport = () => {
    if (sourceType === 'upload') {
      if (!selectedFile) return;
      startImport({ file: selectedFile });
    } else {
      // Official source: no url is sent, so the server downloads the release
      // from its default official BLS URL.
      startImport({});
    }
  };

  const handleConfirmDelete = () => {
    deleteCatalog();
    setConfirmDeleteOpen(false);
  };

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          // Keep the dialog open while an import runs (the Close button is
          // disabled for the same reason); progress stays visible on the
          // provider card either way.
          if (!next && isRunning) return;
          onOpenChange(next);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {t(
                'settings.bls.dialogTitle',
                'German Federal Food Code (Bundeslebensmittelschlüssel) Bulk Import'
              )}
            </DialogTitle>
            <DialogDescription>
              {t(
                'settings.bls.dialogDescription',
                'Import or update the German Federal Food Code (Bundeslebensmittelschlüssel) food catalog on this instance so it can be searched like any other food provider.'
              )}
            </DialogDescription>
          </DialogHeader>

          {isRunning ? (
            <div className="space-y-4 py-4">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
                <span>
                  {t(
                    'settings.bls.importingProgress',
                    'Importing catalog in progress...'
                  )}
                </span>
                {totalKnown && (
                  <span className="ml-auto font-mono text-xs">
                    {status?.progress ?? 0}%
                  </span>
                )}
              </div>
              {totalKnown && <Progress value={status?.progress ?? 0} />}
              <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                <div>
                  {totalKnown ? (
                    <Trans
                      i18nKey="settings.bls.processed2"
                      defaults={
                        'Processed: <processed>{{processed}}</processed> / <total>{{total}}</total>'
                      }
                      values={{
                        processed: status?.processed,
                        total: status?.total,
                      }}
                      components={{ processed: <span />, total: <span /> }}
                    />
                  ) : (
                    <Trans
                      i18nKey="settings.bls.processedOnly"
                      defaults={
                        'Processed: <processed>{{processed}}</processed>'
                      }
                      values={{ processed: status?.processed }}
                      components={{ processed: <span /> }}
                    />
                  )}
                </div>
                <div className="text-right">
                  <Trans
                    i18nKey="settings.bls.importedUpdated"
                    defaults={
                      'Imported: <imported>{{imported}}</imported> | Updated: <updated>{{updated}}</updated>'
                    }
                    values={{
                      imported: status?.imported,
                      updated: status?.updated,
                    }}
                    components={{ imported: <span />, updated: <span /> }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5 py-2">
              {status?.status === 'completed' && (
                <div className="flex items-center gap-2 rounded-md bg-emerald-500/10 p-3 text-xs text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    {t(
                      'settings.bls.lastImportSuccess',
                      'Last import completed successfully ({{imported}} added, {{updated}} updated).',
                      {
                        imported: status.imported,
                        updated: status.updated,
                      }
                    )}
                  </span>
                </div>
              )}

              {status?.status === 'failed' && (
                <div className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-xs text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>
                    {t(
                      'settings.bls.lastImportFailed',
                      'Last import failed: {{error}}',
                      {
                        error:
                          status.error ||
                          t('settings.bls.unknownError', 'Unknown error'),
                      }
                    )}
                  </span>
                </div>
              )}

              {catalog ? (
                <div className="space-y-1 rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">
                  <div className="text-sm font-medium text-foreground">
                    {catalog.displayName}
                  </div>
                  <div>
                    {t(
                      'settings.bls.catalogSummary',
                      'Version {{version}} · {{foodCount}} foods',
                      {
                        version: catalog.version,
                        foodCount: catalog.foodCount,
                      }
                    )}
                  </div>
                  {catalog.importedAt && (
                    <div>
                      {t('settings.bls.importedAt', 'Imported {{date}}', {
                        date: new Date(catalog.importedAt).toLocaleString(),
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'settings.bls.noCatalog',
                    'No BLS release has been imported on this instance yet.'
                  )}
                </p>
              )}

              {catalog && (
                <div className="flex items-center justify-between rounded-md border p-3">
                  <Label
                    htmlFor="bls-visibility"
                    className="text-sm font-medium cursor-pointer"
                  >
                    {t('settings.bls.showInSearch', 'Show BLS in food search')}
                  </Label>
                  <Switch
                    id="bls-visibility"
                    checked={catalog.isActive}
                    disabled={isSettingVisibility}
                    onCheckedChange={(checked) => setVisibility(checked)}
                  />
                </div>
              )}

              {/* Data Source Selection */}
              <div className="space-y-2">
                <Label className="text-xs font-semibold uppercase text-muted-foreground">
                  {t('settings.bls.sourceLabel', 'Source')}
                </Label>
                <Select
                  value={sourceType}
                  onValueChange={(val) =>
                    setSourceType(val as 'official' | 'upload')
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="official">
                      {t(
                        'settings.bls.officialSource',
                        'Download from official source (Default)'
                      )}
                    </SelectItem>
                    <SelectItem value="upload">
                      {t('settings.bls.uploadZip', 'Upload local ZIP archive')}
                    </SelectItem>
                  </SelectContent>
                </Select>

                {sourceType === 'upload' && (
                  <div className="space-y-2 pt-2">
                    <Input
                      type="file"
                      accept=".zip"
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        setSelectedFile(file);
                      }}
                    />
                    <p className="text-xs text-muted-foreground">
                      {t(
                        'settings.bls.uploadHelp',
                        'Select a BLS ZIP archive downloaded from blsdb.de.'
                      )}
                    </p>
                  </div>
                )}
              </div>

              <div className="rounded-md border bg-muted/30 p-2.5 text-[11px] text-muted-foreground leading-relaxed">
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
              </div>
            </div>
          )}

          <DialogFooter className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t">
            {!isRunning && catalog && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmDeleteOpen(true)}
                disabled={isDeletingCatalog}
                className="text-destructive hover:bg-destructive/10 self-start"
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                {t('settings.bls.clearCatalog', 'Delete BLS Catalog')}
              </Button>
            )}

            <div className="flex items-center gap-2 self-end">
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isRunning}
              >
                {t('common.close', 'Close')}
              </Button>
              <Button
                onClick={handleStartImport}
                disabled={
                  isRunning ||
                  isStartingImport ||
                  (sourceType === 'upload' && !selectedFile)
                }
              >
                {isStartingImport ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Download className="mr-1.5 h-4 w-4" />
                )}
                {t('settings.bls.startImport', 'Start Import')}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmationDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={t('settings.bls.confirmDeleteTitle', 'Delete the BLS catalog?')}
        description={t(
          'settings.bls.confirmDeleteDesc',
          'This removes the imported BLS release from this instance. Foods already logged in diaries are kept as snapshots.'
        )}
        confirmLabel={t('common.delete', 'Delete')}
        variant="destructive"
        onConfirm={handleConfirmDelete}
      />
    </>
  );
}
