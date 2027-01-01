import express, { RequestHandler } from 'express';
import { z } from 'zod';
import { log } from '../../config/logging.js';
import { describeError } from '../../utils/errors.js';
import { trackBackgroundWork } from '../../utils/shutdownHooks.js';
import {
  MAX_RUNNING_SCAN_JOBS,
  createJobIfRoom,
  finishJob,
  readJob,
} from '../../models/labReportScanJobRepository.js';
import { labReportScanRequestSchema } from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import { resolveIsAdmin } from '../../utils/adminCheck.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';
import {
  extractLabReport,
  matchLabReportResults,
  type LabReportScanErrorCategory,
} from '../../services/labReportScanService.js';

const router = express.Router();

/** Each scan reads a document and calls the user's AI provider, so keep it modest. */
export const SCAN_RATE_LIMIT_MAX = 10;
export const SCAN_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const scanRateLimiter = createUserRateLimiter(
  SCAN_RATE_LIMIT_MAX,
  SCAN_RATE_LIMIT_WINDOW_MS
);

router.use(authenticate);
router.use(onBehalfOfMiddleware);
router.use(checkPermissionMiddleware('checkin'));

/**
 * @swagger
 * /v2/lab-reports/scan:
 *   post:
 *     summary: Read a lab report (PDF or photo) with the user's AI provider
 *     description: >
 *       Nothing is saved. The report is read in memory and the results are
 *       returned for the user to review. A PDF must have a text layer; a scanned
 *       PDF is rejected and should be sent as a photo instead.
 *     tags: [Wellness & Metrics]
 *     security: [{ cookieAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [document, mime_type]
 *             properties:
 *               document: { type: string, description: Base64-encoded PDF or image }
 *               mime_type: { type: string, example: application/pdf }
 *     responses:
 *       200: { description: The results read from the report, each matched to a known marker where possible. }
 *       400: { description: Invalid request, an unsupported image type (JPEG, PNG and WebP are accepted) or an unreadable photo, or a document that is too large (a PDF over 30 pages or with more text than one prompt takes, a photo over 8 MB or 50 megapixels included). }
 *       429: { description: Too many scans in a short time. }
 *       403: { description: The AI provider URL is on a private network. }
 *       422: { description: No usable AI provider, an unreadable PDF, or the model did not return readable results. }
 *       502: { description: The AI provider failed. }
 *       504: { description: The AI provider timed out. }
 */

const LAB_REPORT_ERROR_HTTP_STATUS: Record<LabReportScanErrorCategory, number> =
  {
    no_ai_configured: 422,
    unsupported_provider: 422,
    api_key_missing: 422,
    custom_url_missing: 422,
    private_network_forbidden: 403,
    unsupported_media: 400,
    image_too_large: 400,
    document_too_large: 400,
    unreadable_pdf: 422,
    refused: 422,
    truncated: 422,
    no_content: 422,
    parse_error: 422,
    upstream_error: 502,
    timeout: 504,
    busy: 503,
  };

const scanLabReport: RequestHandler = async (req, res, next) => {
  try {
    const body = labReportScanRequestSchema.safeParse(req.body);
    if (!body.success) {
      return res.status(400).json({
        error: 'Invalid request',
        details: body.error.flatten(),
      });
    }
    const retryAfter = scanRateLimiter.hit(req.userId);
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      return res
        .status(429)
        .json({ error: 'Too many lab report scans. Try again shortly.' });
    }
    const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
    const result = await extractLabReport(
      body.data.document,
      body.data.mime_type,
      req.userId,
      isAdmin
    );
    if (!result.success) {
      const status = LAB_REPORT_ERROR_HTTP_STATUS[result.category] ?? 500;
      return res.status(status).json({ error: result.error });
    }
    res.json({
      report: {
        lab_name: result.report.lab_name,
        collected_on: result.report.collected_on,
        fasting: result.report.fasting ?? null,
        results: matchLabReportResults(result.report),
      },
    });
  } catch (error) {
    next(error);
  }
};

router.post('/scan', scanLabReport);

/**
 * @swagger
 * /v2/lab-reports/scan-jobs:
 *   post:
 *     summary: Start a lab report scan that runs on the server
 *     description: >
 *       Same input and limits as `/scan`, but answers 202 at once with a job id
 *       and runs the scan in the background, so a slow AI model is not cut off
 *       by a proxy's request timeout. Poll `GET /scan-jobs/{id}`.
 *     tags: [Wellness & Metrics]
 *     security: [{ cookieAuth: [] }]
 *     responses:
 *       202: { description: The scan was started; the body has the job id. }
 *       400: { description: Invalid request. }
 *       429: { description: Too many scans in a short time or running at once. }
 * /v2/lab-reports/scan-jobs/{id}:
 *   get:
 *     summary: Read a lab report scan job
 *     description: >
 *       `running`, or the finished report or error. A finished job stays
 *       readable for 2 minutes after it is first read, so a lost answer can be
 *       asked for again, then expires (the report is medical data); a job
 *       expires after an hour. An unknown or expired id, or one that belongs to
 *       someone else, is a 404.
 *     tags: [Wellness & Metrics]
 *     security: [{ cookieAuth: [] }]
 *     responses:
 *       200: { description: The job state. }
 *       404: { description: No such job. }
 */
const startScanJob: RequestHandler = async (req, res, next) => {
  try {
    const body = labReportScanRequestSchema.safeParse(req.body);
    if (!body.success) {
      return res.status(400).json({
        error: 'Invalid request',
        details: body.error.flatten(),
      });
    }
    const retryAfter = scanRateLimiter.hit(req.userId);
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      return res
        .status(429)
        .json({ error: 'Too many lab report scans. Try again shortly.' });
    }
    const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
    // The job is held under the signed-in account (the table is owner-only);
    // the scan itself still reads for the profile being acted on.
    const owner = req.authenticatedUserId ?? req.userId;
    const jobId = await createJobIfRoom(owner, MAX_RUNNING_SCAN_JOBS);
    if (!jobId) {
      return res
        .status(429)
        .json({ error: 'Too many lab report scans are already running.' });
    }
    const userId = req.userId;

    trackBackgroundWork(
      (async () => {
        try {
          const result = await extractLabReport(
            body.data.document,
            body.data.mime_type,
            userId,
            isAdmin
          );
          if (!result.success) {
            await finishJob(owner, jobId, {
              status: 'failed',
              httpStatus: LAB_REPORT_ERROR_HTTP_STATUS[result.category] ?? 500,
              error: result.error,
            });
            return;
          }
          await finishJob(owner, jobId, {
            status: 'done',
            report: {
              lab_name: result.report.lab_name,
              collected_on: result.report.collected_on,
              fasting: result.report.fasting ?? null,
              results: matchLabReportResults(result.report),
            },
          });
        } catch (error) {
          log(
            'error',
            '[LAB SCAN] Background scan failed:',
            describeError(error)
          );
          await finishJob(owner, jobId, {
            status: 'failed',
            httpStatus: 500,
            error: 'The scan failed.',
          }).catch(() => undefined);
        }
      })()
    ).catch(() => undefined);

    res.status(202).json({ job_id: jobId });
  } catch (error) {
    next(error);
  }
};

const readScanJob: RequestHandler = async (req, res, next) => {
  try {
    const jobId = String(req.params['id']);
    if (!z.string().uuid().safeParse(jobId).success) {
      return res.status(404).json({ error: 'Scan not found.' });
    }
    const job = await readJob(req.authenticatedUserId ?? req.userId, jobId);
    if (!job) return res.status(404).json({ error: 'Scan not found.' });
    res.json(job);
  } catch (error) {
    next(error);
  }
};

router.post('/scan-jobs', startScanJob);
router.get('/scan-jobs/:id', readScanJob);

export default router;
