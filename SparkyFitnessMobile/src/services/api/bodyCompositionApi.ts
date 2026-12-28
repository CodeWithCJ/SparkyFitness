import type {
  BodyCompositionScanResponse,
  ImportBodyCompositionBody,
  ImportBodyCompositionResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import type { ServerConfig } from '../storage';
import { AI_TIMEOUT_MS } from '../../utils/concurrency';

const SERVICE = 'Body composition API';

/**
 * Reads a result sheet with the user's AI provider. Nothing is saved.
 * POST /api/v2/body-composition/scan
 */
export const scanBodyComposition = (
  document: string,
  mimeType: string
): Promise<BodyCompositionScanResponse> =>
  apiFetch<BodyCompositionScanResponse>({
    endpoint: '/api/v2/body-composition/scan',
    serviceName: SERVICE,
    operation: 'scan result sheet',
    method: 'POST',
    body: { document, mime_type: mimeType },
    timeoutMs: AI_TIMEOUT_MS,
    // The request is a health record, so an error body that quotes it stays out of the log.
    logResponseBody: false,
  });

/** Saves the reviewed values, all or none. POST /api/v2/body-composition/import */
export const importBodyComposition = (
  body: ImportBodyCompositionBody,
  serverConfig: ServerConfig
): Promise<ImportBodyCompositionResponse> =>
  apiFetch<ImportBodyCompositionResponse>({
    endpoint: '/api/v2/body-composition/import',
    serviceName: SERVICE,
    operation: 'import result sheet',
    method: 'POST',
    body,
    serverConfig,
  });
