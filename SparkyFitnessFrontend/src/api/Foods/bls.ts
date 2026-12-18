import { apiCall } from '../api';
import type {
  BlsBulkImportCompletedResponse,
  BlsBulkImportRequest,
  BlsBulkImportStartedResponse,
  BlsCatalogDeleteResponse,
  BlsCatalogStatusResponse,
  BlsCatalogVisibility,
  BlsCatalogVisibilityResponse,
} from '@workspace/shared';

export interface TriggerBlsBulkImportParams {
  file?: File;
  url?: string;
  wait?: boolean;
}

// The 202 answer wraps the started import's status next to a message; with
// ?wait=true the server instead answers once the import finished, spreading
// the final status next to the message. Both shapes are the shared contracts.
export type BlsBulkImportResponse =
  BlsBulkImportStartedResponse | BlsBulkImportCompletedResponse;

export async function fetchBlsStatus(): Promise<BlsCatalogStatusResponse> {
  return apiCall<BlsCatalogStatusResponse>('/foods/bls/status', {
    method: 'GET',
  });
}

export async function triggerBlsBulkImport(
  params: TriggerBlsBulkImportParams
): Promise<BlsBulkImportResponse> {
  const query = params.wait ? '?wait=true' : '';
  const url = `/foods/bls/bulk-import${query}`;

  if (params.file) {
    const formData = new FormData();
    formData.append('file', params.file);
    if (params.url) {
      formData.append('url', params.url);
    }
    return apiCall(url, {
      method: 'POST',
      body: formData,
      isFormData: true,
    });
  }

  // No file: the server downloads the release itself, defaulting to the
  // official BLS URL when no url is sent. German is the only catalog
  // language the import schema accepts.
  const body: BlsBulkImportRequest = { language: 'de' };
  if (params.url) {
    body.url = params.url;
  }
  return apiCall(url, {
    method: 'POST',
    body,
  });
}

export async function deleteBlsCatalog(): Promise<BlsCatalogDeleteResponse> {
  return apiCall<BlsCatalogDeleteResponse>('/foods/bls', {
    method: 'DELETE',
  });
}

export async function setBlsCatalogVisibility(
  active: boolean
): Promise<BlsCatalogVisibilityResponse> {
  const body: BlsCatalogVisibility = { active };
  return apiCall<BlsCatalogVisibilityResponse>('/foods/bls/visibility', {
    method: 'PUT',
    body,
  });
}
