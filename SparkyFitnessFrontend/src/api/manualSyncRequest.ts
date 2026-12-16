import {
  manualSyncRequest,
  type ManualSyncOptions,
  type ManualSyncProviderType,
} from '@workspace/shared';
import { apiCall } from '@/api/api';

/**
 * POSTs the manual sync of one provider row. The path and body come from the
 * shared definition, so the web and the mobile app ask the server the same way.
 */
export const postManualSync = <T = unknown>(
  type: ManualSyncProviderType,
  providerId: string | undefined,
  options?: ManualSyncOptions
): Promise<T> => {
  const request = manualSyncRequest(type, providerId ?? '', options);
  return apiCall<T>(request.path, {
    method: request.method,
    body: JSON.stringify(request.body),
  });
};
