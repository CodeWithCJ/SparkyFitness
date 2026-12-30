import { useState, type ReactNode } from 'react';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import {
  Loader2,
  Download,
  Trash2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useTranslation, Trans } from 'react-i18next';
import type { CatalogStatusResponse } from '@workspace/shared';

type SourceType = 'official' | 'upload';

/** The strings that differ from one catalog source to another. */
export interface CatalogDialogTexts {
  title: string;
  description: string;
  noCatalog: string;
  /** The file input's texts; left out by a source that takes no upload. */
  upload?: {
    /** Above the file input: where to get the file. */
    intro: ReactNode;
    fileLabel: string;
    help: string;
  };
  licenceNotice: ReactNode;
  clearCatalog: string;
  confirmDeleteTitle: string;
  confirmDeleteDescription: string;
}

interface CatalogBulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: CatalogStatusResponse | undefined;
  texts: CatalogDialogTexts;
  /** Prefix of the dialog's element ids, e.g. 'bls'. */
  idPrefix: string;
  /** True when the server can also download the official release itself. */
  hasOfficialDownload?: boolean;
  uploadAccept?: string;
  uploadOptionLabel?: string;
  /** Starts an import; without a file, the official download. */
  onStartImport: (file?: File) => void;
  isStartingImport: boolean;
  onDeleteCatalog: (releaseId: string) => void;
  isDeletingCatalog: boolean;
}

/**
 * The import dialog of a mass-imported food catalog. The strings every source
 * shares keep their `settings.bls.*` keys, which are already translated.
 */
export function CatalogBulkImportDialog({
  open,
  onOpenChange,
  data,
  texts,
  idPrefix,
  hasOfficialDownload = false,
  uploadAccept = '.zip',
  uploadOptionLabel,
  onStartImport,
  isStartingImport,
  onDeleteCatalog,
  isDeletingCatalog,
}: CatalogBulkImportDialogProps) {
  const { t } = useTranslation();
  const [sourceType, setSourceType] = useState<SourceType>(
    hasOfficialDownload ? 'official' : 'upload'
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  // The release the administrator saw when the confirmation opened. The
  // status keeps polling underneath, so the delete must name this one, not
  // whatever is live by the time the button is pressed.
  const [releaseIdToDelete, setReleaseIdToDelete] = useState<string | null>(
    null
  );

  const status = data?.import;
  const catalog = data?.catalog;
  const isRunning = status?.isRunning ?? false;
  // The shared catalog lock outlives the final status (cleanup after it) and
  // is also held by a delete: Start Import and Delete are refused with a 409
  // until it clears, so they stay off while it is held.
  const isCatalogLocked = !isRunning && (status?.lockHeld ?? false);
  const isBusy = isRunning || isCatalogLocked;
  // A streamed import only knows its row count once the stream ends, so
  // total stays 0 while it runs: show the processed count alone (no
  // "X / 0", no "0 %") until the final status arrives.
  const totalKnown = (status?.total ?? 0) > 0;

  // A file input cannot be set from state, and it is recreated empty whenever
  // it unmounts: the dialog closing, the progress view replacing the form, a
  // switch to the official source. Drop the retained file at exactly those
  // moments, so Start Import can never upload a file the input no longer
  // shows. (State adjusted while rendering, as React recommends for state that
  // follows another value, rather than in an effect.)
  const isUploadFormShown = open && !isRunning && sourceType === 'upload';
  const [wasUploadFormShown, setWasUploadFormShown] =
    useState(isUploadFormShown);
  if (wasUploadFormShown !== isUploadFormShown) {
    setWasUploadFormShown(isUploadFormShown);
    if (!isUploadFormShown) setSelectedFile(null);
  }

  const handleStartImport = () => {
    if (sourceType === 'upload') {
      if (!selectedFile) return;
      onStartImport(selectedFile);
    } else {
      // Official source: the server downloads the release itself.
      onStartImport();
    }
  };

  const handleConfirmDelete = () => {
    if (releaseIdToDelete) onDeleteCatalog(releaseIdToDelete);
    setConfirmDeleteOpen(false);
    setReleaseIdToDelete(null);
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
            <DialogTitle>{texts.title}</DialogTitle>
            <DialogDescription>{texts.description}</DialogDescription>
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
              {/* After a delete the last import's result describes nothing, so it
                  only shows while a release is live. A failure always shows. */}
              {status?.status === 'completed' && catalog && (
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

              {isCatalogLocked && (
                <div className="flex items-center gap-2 rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  <span>
                    {t(
                      'settings.bls.catalogBusy',
                      'The catalog is finishing up. Start Import and Delete are available again in a moment.'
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
                  {texts.noCatalog}
                </p>
              )}

              {/* Data Source Selection */}
              <div className="space-y-2">
                {hasOfficialDownload && texts.upload && (
                  <>
                    <Label
                      htmlFor={`${idPrefix}-source`}
                      className="text-xs font-semibold uppercase text-muted-foreground"
                    >
                      {t('settings.bls.sourceLabel', 'Source')}
                    </Label>
                    <Select
                      value={sourceType}
                      onValueChange={(val) => setSourceType(val as SourceType)}
                    >
                      <SelectTrigger id={`${idPrefix}-source`}>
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
                          {uploadOptionLabel ??
                            t(
                              'settings.bls.uploadZip',
                              'Upload local ZIP archive'
                            )}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </>
                )}

                {sourceType === 'upload' && texts.upload && (
                  <div className="space-y-2 pt-2">
                    {texts.upload.intro}
                    <Label htmlFor={`${idPrefix}-zip-file`} className="text-xs">
                      {texts.upload.fileLabel}
                    </Label>
                    <Input
                      id={`${idPrefix}-zip-file`}
                      type="file"
                      accept={uploadAccept}
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        setSelectedFile(file);
                      }}
                    />
                    <p className="text-xs text-muted-foreground">
                      {texts.upload.help}
                    </p>
                  </div>
                )}
              </div>

              <div className="rounded-md border bg-muted/30 p-2.5 text-[11px] text-muted-foreground leading-relaxed">
                {texts.licenceNotice}
              </div>
            </div>
          )}

          <DialogFooter className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 pt-2 border-t">
            {!isRunning && catalog && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setReleaseIdToDelete(catalog.releaseId);
                  setConfirmDeleteOpen(true);
                }}
                disabled={isDeletingCatalog || isCatalogLocked}
                className="text-destructive hover:bg-destructive/10 self-start"
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                {texts.clearCatalog}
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
                  isBusy ||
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
        title={texts.confirmDeleteTitle}
        description={texts.confirmDeleteDescription}
        confirmLabel={t('common.delete', 'Delete')}
        variant="destructive"
        onConfirm={handleConfirmDelete}
      />
    </>
  );
}
