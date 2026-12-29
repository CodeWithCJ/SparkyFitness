import { apiCall } from '@/api/api';
import {
  bodyCompositionScanResponseSchema,
  importBodyCompositionResponseSchema,
  type BodyCompositionScanResponse,
  type ImportBodyCompositionBody,
  type ImportBodyCompositionResponse,
} from '@workspace/shared';

/** Reads a result sheet. Nothing is saved; the values come back for review. */
export const scanBodyComposition = async (
  document: string,
  mimeType: string
): Promise<BodyCompositionScanResponse> =>
  bodyCompositionScanResponseSchema.parse(
    await apiCall('/v2/body-composition/scan', {
      method: 'POST',
      body: { document, mime_type: mimeType },
      // The dialog reports a failure inline, for the current file only.
      suppressErrorToast: true,
    })
  );

export const importBodyComposition = async (
  body: ImportBodyCompositionBody
): Promise<ImportBodyCompositionResponse> =>
  importBodyCompositionResponseSchema.parse(
    await apiCall('/v2/body-composition/import', { method: 'POST', body })
  );
