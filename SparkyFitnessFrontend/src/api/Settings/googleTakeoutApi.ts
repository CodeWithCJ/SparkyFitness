import { apiCall } from '@/api/api';
import type {
  GoogleTakeoutFilePayload,
  GoogleTakeoutImportRequest,
  GoogleTakeoutImportResponse,
  GoogleTakeoutPreviewResponse,
} from '@workspace/shared';

export async function previewGoogleTakeout(
  files: GoogleTakeoutFilePayload[]
): Promise<GoogleTakeoutPreviewResponse> {
  return apiCall('/v2/google-takeout/preview', {
    method: 'POST',
    body: { files },
  });
}

export async function importGoogleTakeout(
  payload: GoogleTakeoutImportRequest
): Promise<GoogleTakeoutImportResponse> {
  return apiCall('/v2/google-takeout/import', {
    method: 'POST',
    body: payload,
  });
}
