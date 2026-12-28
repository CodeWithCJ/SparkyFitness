import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Input } from '@/components/ui/input';
import { Loader2, Upload, CheckCircle2, AlertCircle } from 'lucide-react';
import { toast } from '@/hooks/use-toast';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { extractMatchingTextFilesFromZip } from '@/utils/zipReader';
import { useGoogleTakeoutImport } from '@/hooks/Settings/useGoogleTakeoutImport';
import type {
  GoogleTakeoutCategory,
  GoogleTakeoutConflictPolicy,
  GoogleTakeoutFilePayload,
  GoogleTakeoutImportResponse,
  GoogleTakeoutPreviewResponse,
} from '@workspace/shared';

interface GoogleTakeoutImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const ALL_CATEGORIES: GoogleTakeoutCategory[] = [
  'steps',
  'measurements',
  'sleep',
  'workouts',
  'heart_rate',
  'hydration',
  'calories',
];

const MAX_REQUEST_BYTES = 7.5 * 1024 * 1024;
const MAX_FILES_PER_REQUEST = 500;

function chunkFilesByBudget(
  files: GoogleTakeoutFilePayload[],
  maxCount: number,
  maxBytes: number
): {
  chunks: GoogleTakeoutFilePayload[][];
  oversized: string[];
} {
  const chunks: GoogleTakeoutFilePayload[][] = [];
  const oversized: string[] = [];
  let current: GoogleTakeoutFilePayload[] = [];
  let currentBytes = 256; // JSON envelope overhead

  for (const file of files) {
    const entryBytes = file.path.length + file.content.length + 64;
    if (entryBytes > maxBytes) {
      oversized.push(file.path);
      continue;
    }
    if (
      current.length > 0 &&
      (current.length >= maxCount || currentBytes + entryBytes > maxBytes)
    ) {
      chunks.push(current);
      current = [];
      currentBytes = 256;
    }
    current.push(file);
    currentBytes += entryBytes;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return { chunks, oversized };
}

const isRelevantTakeoutPath = (path: string): boolean => {
  const lower = path.toLowerCase();
  return (
    lower.endsWith('.json') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.tcx') ||
    lower.endsWith('.xml')
  );
};

export function GoogleTakeoutImportDialog({
  open,
  onOpenChange,
}: GoogleTakeoutImportDialogProps) {
  const { t } = useTranslation();
  const { activeUserId } = useActiveUser();
  const { previewTakeout, importTakeout } = useGoogleTakeoutImport();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [extracting, setExtracting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [files, setFiles] = useState<GoogleTakeoutFilePayload[]>([]);
  const [targetOwnerUserId, setTargetOwnerUserId] = useState<
    string | undefined
  >(undefined);
  const [preview, setPreview] = useState<GoogleTakeoutPreviewResponse | null>(
    null
  );
  const [selectedCategories, setSelectedCategories] = useState<
    Set<GoogleTakeoutCategory>
  >(new Set(ALL_CATEGORIES));
  const [conflictPolicy, setConflictPolicy] =
    useState<GoogleTakeoutConflictPolicy>('skip_existing');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [result, setResult] = useState<GoogleTakeoutImportResponse | null>(
    null
  );

  const resetState = () => {
    setFiles([]);
    setPreview(null);
    setResult(null);
    setStartDate('');
    setEndDate('');
    setSelectedCategories(new Set(ALL_CATEGORIES));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) resetState();
    onOpenChange(nextOpen);
  };

  const handleFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    if (picked.length === 0) return;

    setExtracting(true);
    setPreview(null);
    setResult(null);
    const ownerAtStart = activeUserId ?? undefined;
    setTargetOwnerUserId(ownerAtStart);
    try {
      const collected: GoogleTakeoutFilePayload[] = [];
      const extractionWarnings: string[] = [];
      for (const f of picked) {
        if (f.name.toLowerCase().endsWith('.zip')) {
          const extracted = await extractMatchingTextFilesFromZip(
            f,
            isRelevantTakeoutPath,
            undefined,
            (fileName, sizeBytes) => {
              const mb = (sizeBytes / (1024 * 1024)).toFixed(1);
              extractionWarnings.push(
                t(
                  'settings.dataImport.googleTakeout.oversizedZipEntry',
                  'Skipped {{file}} ({{size}} MB exceeds the 15 MB per-file limit).',
                  { file: fileName, size: mb }
                )
              );
            }
          );
          collected.push(...extracted);
        } else if (isRelevantTakeoutPath(f.name)) {
          collected.push({ path: f.name, content: await f.text() });
        }
      }

      if (collected.length === 0) {
        toast({
          title: t(
            'settings.dataImport.googleTakeout.noFilesTitle',
            'No supported files found'
          ),
          description:
            extractionWarnings[0] ??
            t(
              'settings.dataImport.googleTakeout.noFilesDescription',
              'Please choose a Google Takeout .zip archive or extracted .json, .csv, or .tcx files.'
            ),
          variant: 'destructive',
        });
        return;
      }

      const { chunks, oversized } = chunkFilesByBudget(
        collected,
        MAX_FILES_PER_REQUEST,
        MAX_REQUEST_BYTES
      );
      for (const path of oversized) {
        extractionWarnings.push(
          t(
            'settings.dataImport.googleTakeout.oversizedRequestEntry',
            'Skipped {{file}} because it exceeds the 7.5 MB upload batch limit.',
            { file: path }
          )
        );
      }

      const merged: GoogleTakeoutPreviewResponse = {
        detectedFormat: 'unknown',
        filesRecognized: 0,
        filesIgnored: 0,
        minDate: null,
        maxDate: null,
        counts: {
          steps: 0,
          measurements: 0,
          sleep: 0,
          workouts: 0,
          heart_rate: 0,
          hydration: 0,
          calories: 0,
        },
        warnings: [...extractionWarnings],
      };
      const formatsSeen = new Set<string>();
      const validFiles: GoogleTakeoutFilePayload[] = [];
      for (const chunk of chunks) {
        const res = await previewTakeout({
          files: chunk,
          ownerUserId: ownerAtStart,
        });
        validFiles.push(...chunk);
        if (res.detectedFormat !== 'unknown') {
          formatsSeen.add(res.detectedFormat);
        }
        merged.filesRecognized += res.filesRecognized;
        merged.filesIgnored += res.filesIgnored;
        if (res.minDate && (!merged.minDate || res.minDate < merged.minDate)) {
          merged.minDate = res.minDate;
        }
        if (res.maxDate && (!merged.maxDate || res.maxDate > merged.maxDate)) {
          merged.maxDate = res.maxDate;
        }
        for (const cat of ALL_CATEGORIES) {
          merged.counts[cat] += res.counts[cat];
        }
        merged.warnings.push(...res.warnings);
      }
      merged.detectedFormat =
        formatsSeen.size > 1 || formatsSeen.has('mixed')
          ? 'mixed'
          : formatsSeen.has('google_fit')
            ? 'google_fit'
            : formatsSeen.has('google_health')
              ? 'google_health'
              : 'unknown';
      setFiles(validFiles);
      setPreview(merged);
      if (merged.minDate) setStartDate(merged.minDate);
      if (merged.maxDate) setEndDate(merged.maxDate);
    } catch (err) {
      toast({
        title: t(
          'settings.dataImport.googleTakeout.parseErrorTitle',
          'Could not read Takeout archive'
        ),
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setExtracting(false);
    }
  };

  const toggleCategory = (cat: GoogleTakeoutCategory) => {
    setSelectedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const handleImport = async () => {
    if (files.length === 0 || selectedCategories.size === 0) return;
    setImporting(true);
    setResult(null);
    const importOwnerUserId = targetOwnerUserId ?? activeUserId ?? undefined;
    const categories = Array.from(selectedCategories);
    const combined: GoogleTakeoutImportResponse = {
      imported: {
        steps: 0,
        measurements: 0,
        sleep: 0,
        workouts: 0,
        heart_rate: 0,
        hydration: 0,
        calories: 0,
      },
      skipped: {
        steps: 0,
        measurements: 0,
        sleep: 0,
        workouts: 0,
        heart_rate: 0,
        hydration: 0,
        calories: 0,
      },
      errors: [],
    };
    const { chunks, oversized } = chunkFilesByBudget(
      files,
      MAX_FILES_PER_REQUEST,
      MAX_REQUEST_BYTES
    );
    for (const path of oversized) {
      combined.errors.push(
        t(
          'settings.dataImport.googleTakeout.oversizedRequestEntry',
          'Skipped {{file}} because it exceeds the 7.5 MB upload batch limit.',
          { file: path }
        )
      );
    }

    let currentChunkIndex = 0;
    try {
      for (let i = 0; i < chunks.length; i++) {
        currentChunkIndex = i;
        const chunk = chunks[i];
        if (!chunk || chunk.length === 0) continue;
        const res = await importTakeout({
          payload: {
            files: chunk,
            categories,
            conflictPolicy,
            ...(startDate ? { startDate } : {}),
            ...(endDate ? { endDate } : {}),
          },
          ownerUserId: importOwnerUserId,
        });
        for (const cat of ALL_CATEGORIES) {
          combined.imported[cat] += res.imported[cat];
          combined.skipped[cat] += res.skipped[cat];
        }
        combined.errors.push(...res.errors);
        setResult({
          imported: { ...combined.imported },
          skipped: { ...combined.skipped },
          errors: [...combined.errors],
        });
      }

      if (combined.errors.length === 0) {
        toast({
          title: t(
            'settings.dataImport.googleTakeout.importSuccessTitle',
            'Google Takeout import complete'
          ),
          description: t(
            'settings.dataImport.googleTakeout.importSuccessDescription',
            'Your historical Google Fit / Google Health data has been imported.'
          ),
        });
      } else {
        toast({
          title: t(
            'settings.dataImport.googleTakeout.importPartialTitle',
            'Google Takeout import completed with errors'
          ),
          description: combined.errors[0],
          variant: 'destructive',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      combined.errors.push(
        t(
          'settings.dataImport.googleTakeout.chunkFailedError',
          'Batch {{current}} of {{total}} failed: {{message}}',
          {
            current: currentChunkIndex + 1,
            total: chunks.length,
            message: msg,
          }
        )
      );
      setResult({
        imported: { ...combined.imported },
        skipped: { ...combined.skipped },
        errors: [...combined.errors],
      });
      toast({
        title: t(
          'settings.dataImport.googleTakeout.importErrorTitle',
          'Import failed'
        ),
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setImporting(false);
    }
  };

  const categoryLabels: Record<GoogleTakeoutCategory, string> = {
    steps: t(
      'settings.dataImport.googleTakeout.categories.steps',
      'Daily Steps'
    ),
    measurements: t(
      'settings.dataImport.googleTakeout.categories.measurements',
      'Body Measurements (Weight, Body Fat, Height, BMR)'
    ),
    sleep: t(
      'settings.dataImport.googleTakeout.categories.sleep',
      'Sleep Sessions & Stages'
    ),
    workouts: t(
      'settings.dataImport.googleTakeout.categories.workouts',
      'Workouts & TCX Activities'
    ),
    heart_rate: t(
      'settings.dataImport.googleTakeout.categories.heartRate',
      'Heart Rate, Blood Pressure & Temperature'
    ),
    hydration: t(
      'settings.dataImport.googleTakeout.categories.hydration',
      'Hydration / Water'
    ),
    calories: t(
      'settings.dataImport.googleTakeout.categories.calories',
      'Active Calories'
    ),
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t(
              'settings.dataImport.googleTakeout.dialogTitle',
              'Import Google Takeout (Google Fit / Health)'
            )}
          </DialogTitle>
          <DialogDescription>
            {t(
              'settings.dataImport.googleTakeout.dialogDescription',
              'Upload your Google Takeout .zip archive or extracted Fit / Google Health files. Your archive is extracted locally in your browser before uploading.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              ref={fileInputRef}
              type="file"
              accept=".zip,.json,.csv,.tcx,.xml"
              multiple
              onChange={handleFilesChange}
              disabled={extracting || importing}
            />
            {extracting && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t(
                  'settings.dataImport.googleTakeout.readingArchive',
                  'Reading archive...'
                )}
              </div>
            )}
          </div>

          {preview && (
            <div className="space-y-4 rounded-md border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{preview.detectedFormat}</Badge>
                <span className="text-sm text-muted-foreground">
                  {t(
                    'settings.dataImport.googleTakeout.filesSummary',
                    '{{recognized}} recognized files ({{minDate}} – {{maxDate}})',
                    {
                      recognized: preview.filesRecognized,
                      minDate: preview.minDate ?? '—',
                      maxDate: preview.maxDate ?? '—',
                    }
                  )}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {ALL_CATEGORIES.map((cat) => (
                  <label
                    key={cat}
                    className="flex items-center justify-between gap-2 rounded border p-2 text-sm cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Checkbox
                        checked={selectedCategories.has(cat)}
                        onCheckedChange={() => toggleCategory(cat)}
                      />
                      <span>{categoryLabels[cat]}</span>
                    </span>
                    <Badge variant="outline">{preview.counts[cat]}</Badge>
                  </label>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="takeout-start">
                    {t(
                      'settings.dataImport.googleTakeout.startDate',
                      'From date'
                    )}
                  </Label>
                  <Input
                    id="takeout-start"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="takeout-end">
                    {t('settings.dataImport.googleTakeout.endDate', 'To date')}
                  </Label>
                  <Input
                    id="takeout-end"
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>
                  {t(
                    'settings.dataImport.googleTakeout.conflictLabel',
                    'If a day already has data'
                  )}
                </Label>
                <RadioGroup
                  value={conflictPolicy}
                  onValueChange={(v) =>
                    setConflictPolicy(v as GoogleTakeoutConflictPolicy)
                  }
                >
                  <div className="flex items-center gap-2">
                    <RadioGroupItem value="skip_existing" id="skip-existing" />
                    <Label htmlFor="skip-existing" className="font-normal">
                      {t(
                        'settings.dataImport.googleTakeout.skipExisting',
                        'Skip existing days (keeps your manual and synced records safe)'
                      )}
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <RadioGroupItem
                      value="overwrite_takeout"
                      id="overwrite-takeout"
                    />
                    <Label htmlFor="overwrite-takeout" className="font-normal">
                      {t(
                        'settings.dataImport.googleTakeout.overwriteTakeout',
                        'Update previous Google Takeout imports'
                      )}
                    </Label>
                  </div>
                </RadioGroup>
              </div>
              {preview.warnings.length > 0 && (
                <div className="space-y-1 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-900 dark:text-amber-200">
                  {preview.warnings.slice(0, 5).map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                  {preview.warnings.length > 5 && (
                    <div>
                      {t(
                        'settings.dataImport.googleTakeout.moreWarnings',
                        '+{{count}} more warning(s)',
                        { count: preview.warnings.length - 5 }
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {result && (
            <div className="space-y-2 rounded-md border bg-muted/30 p-4 text-sm">
              <div className="flex items-center gap-2 font-medium">
                {result.errors.length === 0 ? (
                  <CheckCircle2 className="h-4 w-4 text-green-600" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-amber-600" />
                )}
                {t(
                  'settings.dataImport.googleTakeout.resultsTitle',
                  'Import Results'
                )}
              </div>
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                {ALL_CATEGORIES.map((cat) => (
                  <div key={cat} className="text-xs text-muted-foreground">
                    {categoryLabels[cat]}:{' '}
                    {t(
                      'settings.dataImport.googleTakeout.categoryResultCounts',
                      '{{imported}} imported, {{skipped}} skipped',
                      {
                        imported: result.imported[cat],
                        skipped: result.skipped[cat],
                      }
                    )}
                  </div>
                ))}
              </div>
              {result.errors.length > 0 && (
                <p className="text-xs text-destructive">
                  {result.errors.slice(0, 3).join('; ')}
                </p>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => handleClose(false)}>
            {t('common.close', 'Close')}
          </Button>
          <Button
            onClick={handleImport}
            disabled={
              !preview ||
              files.length === 0 ||
              selectedCategories.size === 0 ||
              importing ||
              extracting
            }
          >
            {importing ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Upload className="mr-2 h-4 w-4" />
            )}
            {t('settings.dataImport.googleTakeout.startImport', 'Import Data')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
