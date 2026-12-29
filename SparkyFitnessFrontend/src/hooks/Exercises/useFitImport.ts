import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ImportFitResponse } from '@workspace/shared';
import { toast } from '@/hooks/use-toast';
import { useImportFitFilesMutation } from './useExercises';

/**
 * Upload state for the workout file (FIT, GPX, TCX) import. The endpoint always
 * answers 200 with mixed per-file results, so success and failure both land in
 * `response` and the summary toast is composed from the counts.
 */
export const useFitImport = () => {
  const { t } = useTranslation();
  const [response, setResponse] = useState<ImportFitResponse | null>(null);
  const { mutateAsync, isPending } = useImportFitFilesMutation();
  // The uploaded files in result order, so a skipped one can be sent again
  // after the form has been cleared.
  const [sentFiles, setSentFiles] = useState<File[]>([]);

  // Returns true only when every file imported cleanly (no per-file failures).
  // Partial or request-level failures return false so the caller can retain the
  // files for re-import instead of clearing them.
  const importFiles = async (files: File[]): Promise<boolean> => {
    if (files.length === 0) return false;
    setResponse(null);
    try {
      const result = await mutateAsync({ files });
      setSentFiles(files);
      setResponse(result);
      const imported = result.created + result.updated;
      if (result.failed === 0) {
        toast({
          title: t('exercise.importFit.successTitle', 'Import complete'),
          description:
            result.skipped > 0
              ? t(
                  'exercise.importFit.skippedDescription',
                  '{{imported}} imported, {{skipped}} already in your diary.',
                  { imported, skipped: result.skipped }
                )
              : t(
                  'exercise.importFit.successDescription',
                  '{{count}} activities imported.',
                  { count: imported }
                ),
        });
        return true;
      } else {
        toast({
          title: t(
            'exercise.importFit.partialTitle',
            'Import finished with errors'
          ),
          description: t(
            'exercise.importFit.partialDescription',
            '{{imported}} imported, {{failed}} failed. See the results below.',
            { imported, failed: result.failed }
          ),
          variant: imported > 0 ? 'default' : 'destructive',
        });
        return false;
      }
    } catch {
      // Request-level failure (network, size limit, auth) — apiCall already
      // surfaced an error toast; there are no per-file results to show.
      return false;
    }
  };

  // Imports one skipped file after all and puts its new result in its row.
  const importAnyway = async (index: number): Promise<void> => {
    const file = sentFiles[index];
    if (!file) return;
    try {
      const { results } = await mutateAsync({
        files: [file],
        allowDuplicates: true,
      });
      const replacement = results[0];
      if (!replacement) return;
      setResponse(
        (current) =>
          current && {
            ...current,
            results: current.results.map((row, i) =>
              i !== index
                ? row
                : replacement.status === 'failed'
                  ? // Keep the match, so the row can still be tried again.
                    { ...replacement, duplicateOf: row.duplicateOf }
                  : replacement
            ),
          }
      );
    } catch {
      // apiCall already surfaced an error toast; the row stays skipped.
    }
  };

  return { importFiles, importAnyway, response, isImporting: isPending };
};
