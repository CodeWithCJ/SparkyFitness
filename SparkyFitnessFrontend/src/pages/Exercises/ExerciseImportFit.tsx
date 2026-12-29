import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Loader2, Upload } from 'lucide-react';
import { sourceDisplayName, type ImportFitFileResult } from '@workspace/shared';
import { useFitImport } from '@/hooks/Exercises/useFitImport';
import { exerciseDisplayLabel } from '@/utils/exerciseDisplayLabels';

const MAX_FILES = 10;

const statusVariant = (
  status: ImportFitFileResult['status']
): 'default' | 'secondary' | 'destructive' => {
  if (status === 'failed') return 'destructive';
  if (status === 'updated' || status === 'skipped') return 'secondary';
  return 'default';
};

const ExerciseImportFit = ({
  onDirtyChange,
}: {
  onDirtyChange: (dirty: boolean) => void;
}) => {
  const { t } = useTranslation();
  const [files, setFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { importFiles, importAnyway, response, isImporting } = useFitImport();

  // The launcher confirms closing only while this form is dirty. Importing
  // clears the file list, so a clean state closes freely.
  const isDirty = files.length > 0;
  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleFilesSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    setFiles(Array.from(event.target.files ?? []).slice(0, MAX_FILES));
  };

  const handleImport = async () => {
    // Clear the file list only when every file imported cleanly. On partial or
    // request-level failure the files are retained so the user can fix and
    // re-import them rather than losing them from the picker.
    const succeeded = await importFiles(files);
    if (succeeded) {
      setFiles([]);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>
            {t('exercise.importFit.filesTitle', 'Import Workout Files')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {t(
              'exercise.importFit.filesDescription',
              'Upload FIT, GPX or TCX workout files exported from your device or app (up to 10 at a time, 10 MB each). Each file becomes a diary entry with its route, heart rate and laps. Re-uploading a file updates its entry, and a workout already in your diary is skipped.'
            )}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              ref={fileInputRef}
              type="file"
              accept=".fit,.gpx,.tcx"
              multiple
              onChange={handleFilesSelected}
              disabled={isImporting}
              className="sm:max-w-md"
            />
            <Button
              onClick={handleImport}
              disabled={files.length === 0 || isImporting}
            >
              {isImporting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Upload className="mr-2 h-4 w-4" />
              )}
              {isImporting
                ? t('exercise.importFit.importing', 'Importing...')
                : t(
                    'exercise.importFit.importButton',
                    'Import {{count}} file(s)',
                    {
                      count: files.length,
                    }
                  )}
            </Button>
          </div>
        </CardContent>
      </Card>
      {response && (
        <Card>
          <CardHeader>
            <CardTitle>
              {t('exercise.importFit.resultsTitle', 'Import Results')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    {t('exercise.importFit.fileColumn', 'File')}
                  </TableHead>
                  <TableHead>
                    {t('exercise.importFit.statusColumn', 'Status')}
                  </TableHead>
                  <TableHead>
                    {t('exercise.importFit.activityColumn', 'Activity')}
                  </TableHead>
                  <TableHead>
                    {t('exercise.importFit.dateColumn', 'Date')}
                  </TableHead>
                  <TableHead>
                    {t('exercise.importFit.detailsColumn', 'Details')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {response.results.map((result, index) => (
                  <TableRow key={`${result.fileName}-${index}`}>
                    <TableCell className="font-medium">
                      {result.fileName}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(result.status)}>
                        {result.status === 'created' && (
                          <span>
                            {t('exercise.importFit.statusCreated', 'Imported')}
                          </span>
                        )}
                        {result.status === 'updated' && (
                          <span>
                            {t('exercise.importFit.statusUpdated', 'Updated')}
                          </span>
                        )}
                        {result.status === 'skipped' && (
                          <span>
                            {t('exercise.importFit.statusSkipped', 'Skipped')}
                          </span>
                        )}
                        {result.status === 'failed' && (
                          <span>
                            {t('exercise.importFit.statusFailed', 'Failed')}
                          </span>
                        )}
                      </Badge>
                    </TableCell>
                    <TableCell>{result.activityName ?? '—'}</TableCell>
                    <TableCell>{result.entryDate ?? '—'}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {result.duplicateOf ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span>
                            {result.status === 'failed'
                              ? result.reason
                              : t(
                                  'exercise.importFit.alreadyInDiary',
                                  'Already in your diary: {{name}}, {{date}} ({{source}}).',
                                  {
                                    name: exerciseDisplayLabel(
                                      result.duplicateOf.name,
                                      t,
                                      false
                                    ),
                                    date: result.duplicateOf.entryDate,
                                    source: sourceDisplayName(
                                      result.duplicateOf.source ?? 'manual'
                                    ),
                                  }
                                )}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isImporting}
                            onClick={() => importAnyway(index)}
                          >
                            {t(
                              'exercise.importFit.importAnyway',
                              'Import anyway'
                            )}
                          </Button>
                        </div>
                      ) : (
                        (result.reason ?? result.warning ?? '')
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default ExerciseImportFit;
