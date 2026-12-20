import {
  labReportScanJobStartSchema,
  labReportScanJobStatusSchema,
} from '@workspace/shared';
import type {
  DeleteLabImportsResponse,
  DeleteMarkerResultsResponse,
  ImportLabReportBody,
  ImportLabReportResponse,
  LabReportScanJobStart,
  LabReportScanResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { ApiError } from './errors';
import { getActiveServerConfig } from '../storage';
import { AI_TIMEOUT_MS } from '../../utils/concurrency';

const SERVICE = 'Lab Reports API';

const SCAN_POLL_FIRST_MS = 1500;
const SCAN_POLL_MAX_MS = 8000;
/** How long to wait for a model before giving up (the server keeps its own limit). */
const SCAN_WAIT_MS = 35 * 60_000;

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const scanRequest = (document: string, mimeType: string) => ({
  document,
  mime_type: mimeType,
});

/**
 * Reads a lab report (a PDF with a text layer, or a photo) with the user's AI
 * provider. Nothing is saved; the results come back for review.
 *
 * The scan runs on the server and is polled, so a slow model is not cut off by
 * a proxy's request timeout. A server that predates the job routes answers 404
 * and the single long request is used instead.
 * POST /api/v2/lab-reports/scan-jobs, then GET /api/v2/lab-reports/scan-jobs/:id
 */
export const scanLabReport = async (
  document: string,
  mimeType: string
): Promise<LabReportScanResponse> => {
  // The server and account the report was picked for: every request below goes
  // to it, even if the active server is switched while the scan runs.
  const serverConfig = (await getActiveServerConfig()) ?? undefined;
  let started: LabReportScanJobStart;
  try {
    started = labReportScanJobStartSchema.parse(
      await apiFetch<unknown>({
        endpoint: '/api/v2/lab-reports/scan-jobs',
        serviceName: SERVICE,
        serverConfig,
        operation: 'start lab report scan',
        method: 'POST',
        body: scanRequest(document, mimeType),
        timeoutMs: AI_TIMEOUT_MS,
        // The request is a lab report, so an error body that quotes it stays out of the log.
        logResponseBody: false,
      })
    );
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404) {
      return apiFetch<LabReportScanResponse>({
        endpoint: '/api/v2/lab-reports/scan',
        serviceName: SERVICE,
        serverConfig,
        operation: 'scan lab report',
        method: 'POST',
        body: scanRequest(document, mimeType),
        timeoutMs: AI_TIMEOUT_MS,
        logResponseBody: false,
      });
    }
    throw error;
  }

  // One deadline covers the whole wait, including a status request in flight.
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), SCAN_WAIT_MS);
  let delay = SCAN_POLL_FIRST_MS;
  try {
    while (!deadline.signal.aborted) {
      await wait(delay);
      delay = Math.min(Math.round(delay * 1.5), SCAN_POLL_MAX_MS);
      if (deadline.signal.aborted) break;
      let raw: unknown;
      try {
        raw = await apiFetch<unknown>({
          endpoint: `/api/v2/lab-reports/scan-jobs/${encodeURIComponent(started.job_id)}`,
          serviceName: SERVICE,
          serverConfig,
          operation: 'read lab report scan',
          logResponseBody: false,
          signal: deadline.signal,
        });
      } catch (error) {
        if (deadline.signal.aborted) break;
        // The job keeps running on the server, so a blip while asking about it
        // (a proxy 502/503/504, a dropped connection, a timeout) is asked about
        // again rather than ending the scan. The scan is never submitted twice.
        const transient =
          !(error instanceof ApiError) ||
          [502, 503, 504].includes(error.statusCode);
        if (transient) continue;
        throw error;
      }
      // Outside the catch, so a malformed answer fails at once.
      const job = labReportScanJobStatusSchema.parse(raw);
      if (job.status === 'done') return { report: job.report };
      if (job.status === 'failed') {
        throw new ApiError(job.error, job.http_status);
      }
    }
  } finally {
    clearTimeout(timer);
  }
  throw new ApiError('The scan took too long. Try again.', 504);
};

/**
 * Saves one reviewed report and all of its results together.
 * POST /api/v2/lab-results/imports
 */
export const importLabReport = (
  body: ImportLabReportBody
): Promise<ImportLabReportResponse> =>
  apiFetch<ImportLabReportResponse>({
    endpoint: '/api/v2/lab-results/imports',
    serviceName: SERVICE,
    operation: 'import lab report',
    method: 'POST',
    body,
    logResponseBody: false,
  });

/**
 * Deletes every imported report with its results, and any of your own markers
 * that leaves empty. Results you entered by hand are kept.
 * DELETE /api/v2/lab-results/imports
 */
export const deleteLabImports = (): Promise<DeleteLabImportsResponse> =>
  apiFetch<DeleteLabImportsResponse>({
    endpoint: '/api/v2/lab-results/imports',
    serviceName: SERVICE,
    operation: 'delete lab imports',
    method: 'DELETE',
  });

/**
 * Deletes every result of one built-in marker.
 * DELETE /api/v2/lab-results/entries?markerKey=
 */
export const deleteBuiltinMarkerResults = (
  markerKey: string
): Promise<DeleteMarkerResultsResponse> =>
  apiFetch<DeleteMarkerResultsResponse>({
    endpoint: `/api/v2/lab-results/entries?markerKey=${encodeURIComponent(markerKey)}`,
    serviceName: SERVICE,
    operation: 'delete built-in marker results',
    method: 'DELETE',
  });
