import { apiCall } from '@/api/api';
import type {
  GoogleTakeoutFilePayload,
  GoogleTakeoutImportRequest,
  GoogleTakeoutImportResponse,
  GoogleTakeoutPreviewResponse,
} from '@workspace/shared';

function ownerHeaders(
  ownerUserId?: string
): Record<string, string> | undefined {
  return ownerUserId ? { 'x-on-behalf-of-user-id': ownerUserId } : undefined;
}

export async function previewGoogleTakeout(
  files: GoogleTakeoutFilePayload[],
  ownerUserId?: string
): Promise<GoogleTakeoutPreviewResponse> {
  return apiCall('/v2/google-takeout/preview', {
    method: 'POST',
    headers: ownerHeaders(ownerUserId),
    body: { files },
  });
}

export async function importGoogleTakeout(
  payload: GoogleTakeoutImportRequest,
  ownerUserId?: string
): Promise<GoogleTakeoutImportResponse> {
  return apiCall('/v2/google-takeout/import', {
    method: 'POST',
    headers: ownerHeaders(ownerUserId),
    body: payload,
  });
}
