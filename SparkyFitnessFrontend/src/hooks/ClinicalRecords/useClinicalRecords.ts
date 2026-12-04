import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { bloodPressureKeys, checkInKeys } from '@/api/keys/checkin';
import { dailyProgressKeys } from '@/api/keys/diary';
import { immunizationKeys } from '@/api/keys/immunizations';
import { reportKeys } from '@/api/keys/reports';
import { invalidateLabs } from '@/hooks/Labs/useLabResults';
import {
  previewClinicalRecords,
  executeClinicalImport,
  type ClinicalImportPreviewResponse,
  type ClinicalImportExecuteRequest,
  type ClinicalImportExecuteResponse,
  type ParsedVital,
  type ParsedLab,
  type ParsedImmunization,
} from '@/api/ClinicalRecords/clinicalRecordsApi';

export type {
  ClinicalImportPreviewResponse,
  ClinicalImportExecuteRequest,
  ClinicalImportExecuteResponse,
  ParsedVital,
  ParsedLab,
  ParsedImmunization,
};

export const invalidateClinicalRecords = (queryClient: QueryClient) => {
  invalidateLabs(queryClient);
  queryClient.invalidateQueries({ queryKey: checkInKeys.all });
  queryClient.invalidateQueries({ queryKey: bloodPressureKeys.all });
  queryClient.invalidateQueries({ queryKey: immunizationKeys.all });
  queryClient.invalidateQueries({ queryKey: reportKeys.all });
  queryClient.invalidateQueries({ queryKey: dailyProgressKeys.all });
};

export const usePreviewClinicalRecords = () =>
  useMutation({
    mutationFn: (file: File) => previewClinicalRecords(file),
  });

export const useExecuteClinicalImport = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: ClinicalImportExecuteRequest) =>
      executeClinicalImport(payload),
    onSuccess: (result) => {
      if (
        result.vitalsImported > 0 ||
        result.labsImported > 0 ||
        (result.immunizationsImported ?? 0) > 0
      ) {
        invalidateClinicalRecords(queryClient);
      }
    },
  });
};
