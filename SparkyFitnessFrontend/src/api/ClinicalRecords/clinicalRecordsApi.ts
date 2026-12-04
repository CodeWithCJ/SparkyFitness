import { apiCall } from '@/api/api';
import type {
  ParsedVital,
  ParsedLab,
  ParsedImmunization,
  ClinicalImportPreviewResponse,
  ClinicalImportExecuteRequest,
  ClinicalImportExecuteResponse,
} from '@workspace/shared';

export type {
  ParsedVital,
  ParsedLab,
  ParsedImmunization,
  ClinicalImportPreviewResponse,
  ClinicalImportExecuteRequest,
  ClinicalImportExecuteResponse,
};

export async function previewClinicalRecords(
  file: File
): Promise<ClinicalImportPreviewResponse> {
  const formData = new FormData();
  formData.append('file', file);
  return apiCall<ClinicalImportPreviewResponse>(
    '/v2/clinical-records/preview',
    {
      method: 'POST',
      body: formData,
      isFormData: true,
      suppressErrorToast: true,
    }
  );
}

export async function executeClinicalImport(
  payload: ClinicalImportExecuteRequest
): Promise<ClinicalImportExecuteResponse> {
  return apiCall<ClinicalImportExecuteResponse>('/v2/clinical-records/import', {
    method: 'POST',
    body: payload,
    suppressErrorToast: true,
  });
}
