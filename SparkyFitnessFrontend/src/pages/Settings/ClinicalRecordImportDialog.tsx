import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { Upload, Loader2, Activity, FlaskConical, Syringe } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/hooks/use-toast';
import { generateClientId } from '@/utils/generateClientId';
import {
  usePreviewClinicalRecords,
  useExecuteClinicalImport,
  type ClinicalImportPreviewResponse,
  type ParsedVital,
  type ParsedLab,
  type ParsedImmunization,
} from '@/hooks/ClinicalRecords/useClinicalRecords';

const PREVIEW_SAMPLE_LIMIT = 10;

// Preserve the file identity used by reports saved before per-preview retries.
async function labFileIdFor(file: File) {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', arrayBuffer);
    const hashHex = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('');
    const p1 = hashHex.slice(0, 8);
    const p2 = hashHex.slice(8, 12);
    const p3 = `4${hashHex.slice(13, 16)}`;
    const p4 = `8${hashHex.slice(17, 20)}`;
    const p5 = hashHex.slice(20, 32);
    return `${p1}-${p2}-${p3}-${p4}-${p5}`;
  } catch {
    return undefined;
  }
}

interface ClinicalRecordImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImportComplete?: () => void;
}

const ClinicalRecordImportDialog = ({
  open,
  onOpenChange,
  onImportComplete,
}: ClinicalRecordImportDialogProps) => {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewGenRef = useRef(0);
  const importGenRef = useRef(0);

  const { isShown } = useWebFeatures();
  const showLabs = isShown('labResults');
  const showImmunizations = isShown('immunizations');

  const [dragActive, setDragActive] = useState(false);
  const [preview, setPreview] = useState<ClinicalImportPreviewResponse | null>(
    null
  );

  const [includeVitals, setIncludeVitals] = useState(true);
  const [includeLabs, setIncludeLabs] = useState(true);
  const [includeImmunizations, setIncludeImmunizations] = useState(true);
  const [labFileId, setLabFileId] = useState<string>();
  const [clientRequestId, setClientRequestId] = useState<string>('');

  const previewMutation = usePreviewClinicalRecords();
  const importMutation = useExecuteClinicalImport();

  const [loading, setLoading] = useState(false);
  const importing = importMutation.isPending;

  const effectiveIncludeLabs = showLabs && includeLabs;
  const effectiveIncludeImmunizations =
    showImmunizations && includeImmunizations;
  const previewImmunizations: ParsedImmunization[] =
    preview?.immunizations ?? [];

  const reset = () => {
    previewGenRef.current++;
    setLoading(false);
    importGenRef.current++;
    setPreview(null);
    setIncludeVitals(true);
    setIncludeLabs(true);
    setIncludeImmunizations(true);
    setClientRequestId('');
    setLabFileId(undefined);
    setDragActive(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const processFile = async (file: File) => {
    const currentGen = ++previewGenRef.current;
    setLoading(true);
    try {
      const data = await previewMutation.mutateAsync(file);
      if (currentGen !== previewGenRef.current) return;
      // Only read files accepted by the server. A new drop can supersede
      // this preview while the file is being hashed.
      const fileId = await labFileIdFor(file);
      if (currentGen !== previewGenRef.current) return;
      setLoading(false);
      setPreview(data);
      setIncludeVitals(data.vitals.length > 0);
      setIncludeLabs(showLabs && data.labs.length > 0);
      setIncludeImmunizations(
        showImmunizations && (data.immunizations?.length ?? 0) > 0
      );

      // Retry this preview with the same key. Choosing the file again is a
      // new import, even if a previous report for that file was deleted.
      setLabFileId(fileId);
      setClientRequestId(generateClientId());
    } catch (err) {
      if (currentGen !== previewGenRef.current) return;
      toast({
        title: t('common.error', 'Error'),
        description:
          err instanceof Error
            ? err.message
            : t(
                'settings.dataImport.clinical.readFailed',
                'Failed to read clinical health document'
              ),
        variant: 'destructive',
      });
      reset();
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;
    await processFile(file);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    setDragActive(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleImport = async () => {
    if (!preview) return;

    const vitalsToImport = includeVitals ? preview.vitals : [];
    let nonNumericDropped = 0;
    let rangeInvalidDropped = 0;

    const filteredLabs = effectiveIncludeLabs
      ? preview.labs.filter((l) => {
          const isNumeric =
            typeof l.valueNumeric === 'number' &&
            Number.isFinite(l.valueNumeric);
          if (!isNumeric) {
            nonNumericDropped++;
            return false;
          }
          const isRangeValid =
            l.refRangeLow == null ||
            l.refRangeHigh == null ||
            l.refRangeLow <= l.refRangeHigh;
          if (!isRangeValid) {
            rangeInvalidDropped++;
            return false;
          }
          return true;
        })
      : [];
    const labsToImport = filteredLabs;

    const immunizationsToImport = effectiveIncludeImmunizations
      ? previewImmunizations
      : [];

    if (
      vitalsToImport.length === 0 &&
      labsToImport.length === 0 &&
      immunizationsToImport.length === 0
    ) {
      toast({
        title: t('common.notice', 'Notice'),
        description: t(
          'settings.dataImport.clinical.noRowsSelected',
          'Nothing selected for import'
        ),
      });
      return;
    }

    const currentImportGen = ++importGenRef.current;
    const isUuid =
      clientRequestId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        clientRequestId
      );
    try {
      const result = await importMutation.mutateAsync({
        vitals: vitalsToImport,
        labs: labsToImport,
        immunizations: immunizationsToImport,
        ...(labFileId ? { labFileId } : {}),
        clientRequestId: isUuid ? clientRequestId : undefined,
      });

      if (currentImportGen !== importGenRef.current) return;

      const serverDuplicateLabsSkipped = result.labsDuplicateSkipped || 0;
      const serverNonNumericSkipped = Math.max(
        0,
        (result.labsSkipped || 0) - serverDuplicateLabsSkipped
      );
      const totalNonNumericSkipped =
        serverNonNumericSkipped + nonNumericDropped;
      const totalRangeInvalidSkipped = rangeInvalidDropped;
      const totalDuplicateSkipped =
        serverDuplicateLabsSkipped +
        (result.vitalsSkipped || 0) +
        (result.immunizationsSkipped || 0);

      const skipReasons: string[] = [];
      if (totalDuplicateSkipped > 0) {
        skipReasons.push(
          t(
            'settings.dataImport.clinical.duplicatesSkipped',
            '{{count}} duplicate',
            { count: totalDuplicateSkipped }
          )
        );
      }
      const totalFutureSkipped = result.immunizationsFutureSkipped || 0;
      if (totalFutureSkipped > 0) {
        skipReasons.push(
          t(
            'settings.dataImport.clinical.futureSkipped',
            '{{count}} dated in the future',
            { count: totalFutureSkipped }
          )
        );
      }
      if (totalNonNumericSkipped > 0) {
        skipReasons.push(
          t(
            'settings.dataImport.clinical.nonNumericSkipped',
            '{{count}} non-numeric',
            { count: totalNonNumericSkipped }
          )
        );
      }
      if (totalRangeInvalidSkipped > 0) {
        skipReasons.push(
          t(
            'settings.dataImport.clinical.rangeInvalidSkipped',
            '{{count}} invalid range',
            { count: totalRangeInvalidSkipped }
          )
        );
      }

      const successDesc =
        skipReasons.length > 0
          ? t(
              'settings.dataImport.clinical.importSuccessWithReasons',
              'Imported {{vitals}} vital(s), {{labs}} lab result(s) and {{immunizations}} vaccine(s) ({{reasons}} skipped)',
              {
                vitals: result.vitalsImported,
                labs: result.labsImported,
                immunizations: result.immunizationsImported ?? 0,
                reasons: skipReasons.join(', '),
              }
            )
          : t(
              'settings.dataImport.clinical.importSuccess',
              'Imported {{vitals}} vital(s), {{labs}} lab result(s) and {{immunizations}} vaccine(s)',
              {
                vitals: result.vitalsImported,
                labs: result.labsImported,
                immunizations: result.immunizationsImported ?? 0,
              }
            );

      const hasPartialSuccess =
        result.vitalsImported > 0 ||
        result.labsImported > 0 ||
        (result.immunizationsImported ?? 0) > 0;

      if (result.errors && result.errors.length > 0) {
        toast({
          title: hasPartialSuccess
            ? t('common.notice', 'Import Warning')
            : t('common.error', 'Error'),
          description: hasPartialSuccess
            ? t(
                'settings.dataImport.clinical.partialImportWithErrors',
                '{{success}}. Errors: {{errors}}',
                {
                  success: successDesc,
                  errors: result.errors.join(', '),
                }
              )
            : result.errors.join(', '),
          variant: hasPartialSuccess ? 'default' : 'destructive',
        });
        if (hasPartialSuccess) {
          handleOpenChange(false);
          onImportComplete?.();
        }
        return;
      }

      toast({
        title: t('common.success', 'Success'),
        description: successDesc,
      });

      handleOpenChange(false);
      onImportComplete?.();
    } catch (err) {
      if (currentImportGen !== importGenRef.current) return;
      toast({
        title: t('common.error', 'Error'),
        description:
          err instanceof Error
            ? err.message
            : t(
                'settings.dataImport.clinical.importFailed',
                'Failed to import clinical records'
              ),
        variant: 'destructive',
      });
    }
  };

  const validPreviewLabsCount = preview
    ? preview.labs.filter(
        (l) =>
          typeof l.valueNumeric === 'number' &&
          Number.isFinite(l.valueNumeric) &&
          (l.refRangeLow == null ||
            l.refRangeHigh == null ||
            l.refRangeLow <= l.refRangeHigh)
      ).length
    : 0;

  const totalSelectedCount =
    (includeVitals && preview ? preview.vitals.length : 0) +
    (effectiveIncludeLabs && preview ? validPreviewLabsCount : 0) +
    (effectiveIncludeImmunizations ? previewImmunizations.length : 0);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>
            {t(
              'settings.dataImport.clinical.title',
              'Import C-CDA Clinical Records'
            )}
          </DialogTitle>
          <DialogDescription>
            {t(
              'settings.dataImport.clinical.description',
              'Upload a C-CDA XML export (e.g. Epic MyChart DOC*.XML) or a Lucy .zip archive to import vitals and historical lab panels.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto py-2">
          {!preview ? (
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                'flex flex-col items-center justify-center p-8 border-2 border-dashed rounded-lg space-y-4 transition-colors cursor-pointer',
                dragActive
                  ? 'border-primary bg-primary/5'
                  : 'border-muted-foreground/25 hover:border-primary/50'
              )}
              onClick={() => {
                if (!loading) fileInputRef.current?.click();
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xml,.zip"
                className="hidden"
                onChange={handleFileChange}
              />
              <div className="p-3 bg-muted rounded-full">
                {loading ? (
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                ) : (
                  <Upload className="h-6 w-6 text-muted-foreground" />
                )}
              </div>
              <p className="text-sm text-muted-foreground text-center">
                {dragActive ? (
                  <span className="text-primary font-medium">
                    {t(
                      'settings.dataImport.clinical.dropPrompt',
                      'Drop your C-CDA file here'
                    )}
                  </span>
                ) : (
                  t(
                    'settings.dataImport.clinical.selectFilePrompt',
                    'Drag & drop or choose an uncompressed C-CDA .xml file or MyChart Lucy .zip archive'
                  )
                )}
              </p>
              <Button
                variant="outline"
                disabled={loading}
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
              >
                {loading
                  ? t('common.loading', 'Processing...')
                  : t('settings.dataImport.clinical.chooseFile', 'Choose File')}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-sm bg-muted/50 p-3 rounded-lg border">
                <div>
                  <div className="font-medium">
                    {t(
                      'settings.dataImport.clinical.documentsDetected',
                      '{{count}} document(s) detected',
                      { count: preview.sourceDocuments.length }
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {showLabs && showImmunizations
                      ? t(
                          'settings.dataImport.clinical.countsSummaryAll',
                          '{{vitals}} vitals · {{labs}} lab results · {{immunizations}} vaccines',
                          {
                            vitals: preview.vitalsCount,
                            labs: preview.labsCount,
                            immunizations: previewImmunizations.length,
                          }
                        )
                      : showLabs
                        ? t(
                            'settings.dataImport.clinical.countsSummary',
                            '{{vitals}} vitals · {{labs}} lab results',
                            {
                              vitals: preview.vitalsCount,
                              labs: preview.labsCount,
                            }
                          )
                        : showImmunizations
                          ? t(
                              'settings.dataImport.clinical.countsSummaryImmunizations',
                              '{{vitals}} vitals · {{immunizations}} vaccines',
                              {
                                vitals: preview.vitalsCount,
                                immunizations: previewImmunizations.length,
                              }
                            )
                          : t(
                              'settings.dataImport.clinical.recordsDetected',
                              '{{count}} records detected',
                              { count: preview.vitalsCount }
                            )}
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={importing || loading}
                  onClick={() => {
                    setPreview(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                >
                  {t('common.changeFile', 'Change File')}
                </Button>
              </div>

              {/* Category Import Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div
                  className={cn(
                    'flex items-center justify-between p-3.5 rounded-lg border transition-colors',
                    includeVitals ? 'border-primary/40 bg-primary/5' : 'bg-card'
                  )}
                >
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-muted rounded-md text-primary">
                      <Activity className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-sm font-medium">
                        {t('settings.dataImport.clinical.vitalsTab', 'Vitals')}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t(
                          'settings.dataImport.clinical.recordsDetected',
                          '{{count}} records detected',
                          { count: preview.vitals.length }
                        )}
                      </div>
                    </div>
                  </div>
                  <Switch
                    checked={includeVitals}
                    disabled={preview.vitals.length === 0}
                    onCheckedChange={setIncludeVitals}
                    aria-label={t(
                      'settings.dataImport.clinical.toggleVitals',
                      'Toggle vitals import'
                    )}
                  />
                </div>

                {showLabs && (
                  <div
                    className={cn(
                      'flex items-center justify-between p-3.5 rounded-lg border transition-colors',
                      includeLabs ? 'border-primary/40 bg-primary/5' : 'bg-card'
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-muted rounded-md text-primary">
                        <FlaskConical className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="text-sm font-medium">
                          {t(
                            'settings.dataImport.clinical.labsTab',
                            'Lab Results'
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {t(
                            'settings.dataImport.clinical.recordsDetected',
                            '{{count}} records detected',
                            { count: preview.labs.length }
                          )}
                        </div>
                      </div>
                    </div>
                    <Switch
                      checked={includeLabs}
                      disabled={preview.labs.length === 0}
                      onCheckedChange={setIncludeLabs}
                      aria-label={t(
                        'settings.dataImport.clinical.toggleLabs',
                        'Toggle labs import'
                      )}
                    />
                  </div>
                )}

                {showImmunizations && (
                  <div
                    className={cn(
                      'flex items-center justify-between p-3.5 rounded-lg border transition-colors',
                      includeImmunizations
                        ? 'border-primary/40 bg-primary/5'
                        : 'bg-card'
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-muted rounded-md text-primary">
                        <Syringe className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="text-sm font-medium">
                          {t(
                            'settings.dataImport.clinical.immunizationsTab',
                            'Immunizations'
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {t(
                            'settings.dataImport.clinical.recordsDetected',
                            '{{count}} records detected',
                            { count: previewImmunizations.length }
                          )}
                        </div>
                      </div>
                    </div>
                    <Switch
                      checked={includeImmunizations}
                      disabled={previewImmunizations.length === 0}
                      onCheckedChange={setIncludeImmunizations}
                      aria-label={t(
                        'settings.dataImport.clinical.toggleImmunizations',
                        'Toggle immunizations import'
                      )}
                    />
                  </div>
                )}
              </div>

              {/* Sampled Preview Tabs */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    {t(
                      'settings.dataImport.clinical.samplePreviewTitle',
                      'Data Sample Preview'
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t(
                      'settings.dataImport.clinical.samplePreviewHint',
                      'Showing first {{count}} records',
                      { count: PREVIEW_SAMPLE_LIMIT }
                    )}
                  </span>
                </div>

                <Tabs defaultValue="vitals" className="w-full">
                  <TabsList
                    className={cn(
                      'grid w-full',
                      [true, showLabs, showImmunizations].filter(Boolean)
                        .length === 3
                        ? 'grid-cols-3'
                        : showLabs || showImmunizations
                          ? 'grid-cols-2'
                          : 'grid-cols-1'
                    )}
                  >
                    <TabsTrigger value="vitals">
                      {t('settings.dataImport.clinical.vitalsTab', 'Vitals')} (
                      {preview.vitals.length})
                    </TabsTrigger>
                    {showLabs && (
                      <TabsTrigger value="labs">
                        {t(
                          'settings.dataImport.clinical.labsTab',
                          'Lab Results'
                        )}{' '}
                        ({preview.labs.length})
                      </TabsTrigger>
                    )}
                    {showImmunizations && (
                      <TabsTrigger value="immunizations">
                        {t(
                          'settings.dataImport.clinical.immunizationsTab',
                          'Immunizations'
                        )}{' '}
                        ({previewImmunizations.length})
                      </TabsTrigger>
                    )}
                  </TabsList>

                  <TabsContent value="vitals" className="mt-2">
                    {preview.vitals.length === 0 ? (
                      <p className="text-sm text-muted-foreground p-4 text-center">
                        {t(
                          'settings.dataImport.clinical.noVitals',
                          'No vitals found in document'
                        )}
                      </p>
                    ) : (
                      <div className="rounded-md border overflow-hidden">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b bg-muted/40 text-left text-muted-foreground text-xs">
                              <th className="p-2.5 font-medium">
                                {t('common.date', 'Date')}
                              </th>
                              <th className="p-2.5 font-medium">
                                {t('common.type', 'Type')}
                              </th>
                              <th className="p-2.5 font-medium">
                                {t('common.value', 'Value')}
                              </th>
                              <th className="p-2.5 font-medium">
                                {t('common.unit', 'Unit')}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {preview.vitals
                              .slice(0, PREVIEW_SAMPLE_LIMIT)
                              .map((v: ParsedVital, idx: number) => (
                                <tr
                                  key={idx}
                                  className="border-b last:border-0 hover:bg-muted/20"
                                >
                                  <td className="p-2.5 text-xs text-muted-foreground">
                                    {v.isoDate}
                                  </td>
                                  <td className="p-2.5 capitalize">
                                    {v.kind.replace('_', ' ')}
                                  </td>
                                  <td className="p-2.5 font-medium">
                                    {v.value}
                                  </td>
                                  <td className="p-2.5 text-xs text-muted-foreground">
                                    {v.unit}
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </TabsContent>

                  {showLabs && (
                    <TabsContent value="labs" className="mt-2">
                      {preview.labs.length === 0 ? (
                        <p className="text-sm text-muted-foreground p-4 text-center">
                          {t(
                            'settings.dataImport.clinical.noLabs',
                            'No lab results found in document'
                          )}
                        </p>
                      ) : (
                        <div className="rounded-md border overflow-hidden">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b bg-muted/40 text-left text-muted-foreground text-xs">
                                <th className="p-2.5 font-medium">
                                  {t('common.date', 'Date')}
                                </th>
                                <th className="p-2.5 font-medium">
                                  {t('labs.testName', 'Test Name')}
                                </th>
                                <th className="p-2.5 font-medium">
                                  {t('common.value', 'Value')}
                                </th>
                                <th className="p-2.5 font-medium">
                                  {t('labs.refRange', 'Ref Range')}
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {preview.labs
                                .slice(0, PREVIEW_SAMPLE_LIMIT)
                                .map((l: ParsedLab, idx: number) => (
                                  <tr
                                    key={idx}
                                    className="border-b last:border-0 hover:bg-muted/20"
                                  >
                                    <td className="p-2.5 text-xs text-muted-foreground">
                                      {l.entryDate}
                                    </td>
                                    <td className="p-2.5 font-medium">
                                      {l.markerName}
                                    </td>
                                    <td className="p-2.5">
                                      {l.valueNumeric !== undefined
                                        ? l.valueNumeric
                                        : (l.valueText ?? '—')}{' '}
                                      <span className="text-xs text-muted-foreground">
                                        {l.unit || ''}
                                      </span>
                                    </td>
                                    <td className="p-2.5 text-xs text-muted-foreground">
                                      {l.refRangeLow != null &&
                                      l.refRangeHigh != null
                                        ? `${l.refRangeLow} - ${l.refRangeHigh} ${l.unit || ''}`.trim()
                                        : l.refRangeLow != null
                                          ? `>= ${l.refRangeLow} ${l.unit || ''}`.trim()
                                          : l.refRangeHigh != null
                                            ? `<= ${l.refRangeHigh} ${l.unit || ''}`.trim()
                                            : '—'}
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </TabsContent>
                  )}

                  {showImmunizations && (
                    <TabsContent value="immunizations" className="mt-2">
                      {previewImmunizations.length === 0 ? (
                        <p className="text-sm text-muted-foreground p-4 text-center">
                          {t(
                            'settings.dataImport.clinical.noImmunizations',
                            'No immunizations found in document'
                          )}
                        </p>
                      ) : (
                        <div className="rounded-md border overflow-hidden">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b bg-muted/40 text-left text-muted-foreground text-xs">
                                <th className="p-2.5 font-medium">
                                  {t('common.date', 'Date')}
                                </th>
                                <th className="p-2.5 font-medium">
                                  {t(
                                    'settings.dataImport.clinical.vaccine',
                                    'Vaccine'
                                  )}
                                </th>
                                <th className="p-2.5 font-medium">
                                  {t(
                                    'settings.dataImport.clinical.dose',
                                    'Dose'
                                  )}
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {previewImmunizations
                                .slice(0, PREVIEW_SAMPLE_LIMIT)
                                .map((v: ParsedImmunization, idx: number) => (
                                  <tr
                                    key={idx}
                                    className="border-b last:border-0 hover:bg-muted/20"
                                  >
                                    <td className="p-2.5 text-xs text-muted-foreground">
                                      {v.administeredOn}
                                    </td>
                                    <td className="p-2.5 font-medium">
                                      {v.vaccineName}
                                    </td>
                                    <td className="p-2.5 text-xs text-muted-foreground">
                                      {v.doseNumber ?? '—'}
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </TabsContent>
                  )}
                </Tabs>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="mt-2 flex items-center justify-between sm:justify-between w-full">
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          {preview && (
            <Button
              disabled={importing || totalSelectedCount === 0}
              onClick={handleImport}
            >
              {importing
                ? t('common.importing', 'Importing...')
                : t(
                    'settings.dataImport.clinical.importCountButton',
                    'Import {{count}} Records',
                    { count: totalSelectedCount }
                  )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ClinicalRecordImportDialog;
