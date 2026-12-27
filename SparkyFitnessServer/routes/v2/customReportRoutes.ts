import express from 'express';
import { z } from 'zod';
import {
  customReportDataQuerySchema,
  saveCustomReportBodySchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import { makeIpRateLimit } from '../../middleware/ipRateLimit.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import {
  createCustomReport,
  CustomReportLimitError,
  CustomReportNameTakenError,
  deleteCustomReport,
  listCustomReports,
  updateCustomReport,
} from '../../models/customReportRepository.js';
import { getCustomReportData } from '../../services/customReportService.js';

const router = express.Router();

router.use(authenticate);
router.use(onBehalfOfMiddleware);
// The data route reads many days of several metrics, so the whole family has a per-address cap.
router.use(makeIpRateLimit('custom-reports', 300, 60_000));
// Saved reports can reference any metric the owner tracks, so they stay with the owner.
router.use(
  createRequireSelfActor({
    action: 'a custom report request',
    message:
      'Forbidden: custom reports are only available for your own account.',
  })
);

const idSchema = z.uuid();

/**
 * @swagger
 * /v2/custom-reports:
 *   get:
 *     summary: List the person's saved custom reports
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: "{ reports: [...] } ordered by name"
 *       403:
 *         description: Not the owner of these reports
 */
router.get('/', async (req, res, next) => {
  try {
    const reports = await listCustomReports(
      req.userId,
      req.authenticatedUserId || req.userId
    );
    res.json({ reports });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/custom-reports/data:
 *   get:
 *     summary: Daily values of the metrics a custom report plots
 *     description: >
 *       Each requested metric's stored value by day (mood 10-100, energy in kcal, weights
 *       in kg); a day with none is absent. At most 12 metrics and 1830 days.
 *       The estimated `expenditure` is only ever a measured estimate (a day that fell back
 *       to the formula baseline is absent), and over a range longer than 186 days it has one
 *       value a week, on the sampled days, not one per day. A nutrient total of 0 on a day
 *       with food logged is left out as not recorded.
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: metrics
 *         schema: {type: string}
 *         description: Comma separated metric keys (at least one metric or category)
 *       - in: query
 *         name: categories
 *         schema: {type: string}
 *         description: >
 *           Comma separated ids of the person's own numeric measurement categories, at
 *           most 6. One that is not theirs, holds text, or is kept in lbs or inches is
 *           left out.
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: {type: string, format: date}
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: {type: string, format: date}
 *     responses:
 *       200:
 *         description: "{ metrics: { <key>: { <YYYY-MM-DD>: number } }, categories?: { <id>: { unit, days: { <YYYY-MM-DD>: number } } } }"
 *       400:
 *         description: Unknown metric, bad dates or a range over 1830 days
 *       403:
 *         description: Not the owner
 */
router.get('/data', async (req, res, next) => {
  try {
    const parsed = customReportDataQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues.map((issue) => issue.message).join(', '),
      });
    }
    res.json(await getCustomReportData(req.userId, parsed.data));
  } catch (error) {
    next(error);
  }
});

function sendConflict(error: unknown, res: express.Response): boolean {
  if (error instanceof CustomReportNameTakenError) {
    res.status(409).json({ error: error.message, code: 'REPORT_NAME_TAKEN' });
    return true;
  }
  if (error instanceof CustomReportLimitError) {
    res.status(409).json({ error: error.message, code: 'REPORT_LIMIT' });
    return true;
  }
  return false;
}

/**
 * @swagger
 * /v2/custom-reports:
 *   post:
 *     summary: Save a new custom report
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, config]
 *             properties:
 *               name: {type: string, minLength: 1, maxLength: 80}
 *               config:
 *                 type: object
 *                 description: The report definition (shared customReportConfigSchema)
 *     responses:
 *       201:
 *         description: The saved report
 *       400:
 *         description: Invalid name or definition, including a formula that does not read
 *       409:
 *         description: A report with that name exists, or the limit of 50 is reached
 */
router.post('/', async (req, res, next) => {
  try {
    const parsed = saveCustomReportBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    const saved = await createCustomReport(
      req.userId,
      parsed.data,
      req.authenticatedUserId || req.userId
    );
    res.status(201).json(saved);
  } catch (error) {
    if (!sendConflict(error, res)) next(error);
  }
});

/**
 * @swagger
 * /v2/custom-reports/{id}:
 *   put:
 *     summary: Replace a custom report's name and definition
 *     description: >
 *       An omitted `config.medicationIds` leaves the stored medication markers as they
 *       are; an empty list clears them.
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: {type: string, format: uuid}
 *     responses:
 *       200:
 *         description: The saved report
 *       400:
 *         description: Invalid id, name or definition
 *       404:
 *         description: No such report
 *       409:
 *         description: Another report has that name
 */
router.put('/:id', async (req, res, next) => {
  try {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success)
      return res.status(400).json({ error: 'Invalid report id' });
    const parsed = saveCustomReportBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    const saved = await updateCustomReport(
      req.userId,
      id.data,
      parsed.data,
      req.authenticatedUserId || req.userId
    );
    if (!saved) return res.status(404).json({ error: 'Report not found' });
    res.json(saved);
  } catch (error) {
    if (!sendConflict(error, res)) next(error);
  }
});

/**
 * @swagger
 * /v2/custom-reports/{id}:
 *   delete:
 *     summary: Delete a custom report
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: {type: string, format: uuid}
 *     responses:
 *       200:
 *         description: Deleted
 *       404:
 *         description: No such report
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success)
      return res.status(400).json({ error: 'Invalid report id' });
    const deleted = await deleteCustomReport(
      req.userId,
      id.data,
      req.authenticatedUserId || req.userId
    );
    if (!deleted) return res.status(404).json({ error: 'Report not found' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
