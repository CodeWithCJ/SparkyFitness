import express from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  LAB_MARKER_PRESETS,
  createLabMarkerBodySchema,
  createLabReportBodySchema,
  labReportListQuerySchema,
  updateLabReportBodySchema,
  deleteLabReportBodySchema,
  createLabResultBodySchema,
  importLabReportBodySchema,
  isBuiltInLabMarkerKey,
  labResultListQuerySchema,
  mergeLabMarkersBodySchema,
  setLabMarkerNameBodySchema,
  updateLabMarkerBodySchema,
  updateLabResultBodySchema,
} from '@workspace/shared';
import { authenticate } from '../../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import {
  createLabMarker,
  createLabReport,
  createLabResult,
  deleteLabMarker,
  deleteLabMarkerAlias,
  deleteLabMarkerName,
  deleteLabReports,
  deleteLabResult,
  deleteResultsForMarkerKey,
  getLabResultById,
  importLabReport,
  listLabMarkerAliases,
  listLabMarkerNames,
  listLabMarkers,
  listLabResults,
  listLatestLabResults,
  mergeLabMarkers,
  setLabMarkerName,
  updateLabMarker,
  updateLabResult,
} from '../../models/labResultRepository.js';

import {
  listLabReports,
  getLabReport,
  updateLabReport,
  deleteLabReport,
} from '../../models/labReportRepository.js';
import { UnknownLabMarkerError } from '../../utils/errors.js';

const router = express.Router();

router.use(authenticate);
router.use(onBehalfOfMiddleware);
router.use(checkPermissionMiddleware('checkin'));

const uuidSchema = z.string().uuid();

const actingUsers = (req: Request) => ({
  targetUserId: req.userId,
  authenticatedUserId: req.authenticatedUserId || req.userId,
});

const invalidBody = (res: Response, error: z.ZodError) =>
  res
    .status(400)
    .json({ error: 'Invalid request body', details: error.format() });

/**
 * @swagger
 * /v2/lab-results/markers:
 *   get:
 *     summary: List the user's own lab markers
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Custom markers, A to Z
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/LabMarker'
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/lab-results/markers
router.get('/markers', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    res.json(await listLabMarkers(targetUserId, authenticatedUserId));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/markers:
 *   post:
 *     summary: Create a lab marker
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/LabMarkerInput'
 *     responses:
 *       201:
 *         description: The new marker
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LabMarker'
 *       400:
 *         description: Invalid body, or a low bound above the high bound
 *       409:
 *         description: A marker with this name already exists
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// POST /api/v2/lab-results/markers
router.post('/markers', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    const parsed = createLabMarkerBodySchema.safeParse(req.body);
    if (!parsed.success) return invalidBody(res, parsed.error);
    const created = await createLabMarker(
      targetUserId,
      parsed.data,
      authenticatedUserId
    );
    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/markers/aliases:
 *   get:
 *     summary: List the other names of the user's lab markers, saved by merges
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Aliases, A to Z
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/LabMarkerAlias'
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/lab-results/markers/aliases
router.get('/markers/aliases', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    res.json(await listLabMarkerAliases(targetUserId, authenticatedUserId));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/markers/aliases/{id}:
 *   delete:
 *     summary: Forget one alias (results already merged stay where they are)
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Alias id
 *     responses:
 *       200:
 *         description: Deleted
 *       404:
 *         description: Alias not found
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// DELETE /api/v2/lab-results/markers/aliases/:id
router.delete('/markers/aliases/:id', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    if (!uuidSchema.safeParse(req.params.id).success) {
      return res.status(404).json({ error: 'Lab marker alias not found' });
    }
    const deleted = await deleteLabMarkerAlias(
      targetUserId,
      req.params.id,
      authenticatedUserId
    );
    if (!deleted)
      return res.status(404).json({ error: 'Lab marker alias not found' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/markers/names:
 *   get:
 *     summary: List the user's own names for built-in lab markers
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Names, A to Z
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/LabMarkerName'
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/lab-results/markers/names
router.get('/markers/names', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    res.json(await listLabMarkerNames(targetUserId, authenticatedUserId));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/markers/names/{markerKey}:
 *   put:
 *     summary: Rename a built-in lab marker for this user
 *     description: The name is shown in place of the catalog name, and a report printing it is matched to this marker.
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: markerKey
 *         required: true
 *         schema:
 *           type: string
 *         description: Built-in marker key, such as hba1c
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/SetLabMarkerNameInput'
 *     responses:
 *       200:
 *         description: The saved name
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LabMarkerName'
 *       400:
 *         description: Invalid body
 *       404:
 *         description: Not a built-in marker
 *       409:
 *         description: Another marker already has this name
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 *   delete:
 *     summary: Go back to the catalog name of a built-in lab marker
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: markerKey
 *         required: true
 *         schema:
 *           type: string
 *         description: Built-in marker key
 *     responses:
 *       200:
 *         description: Deleted
 *       404:
 *         description: The marker has no name of the user's
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// PUT /api/v2/lab-results/markers/names/:markerKey
router.put('/markers/names/:markerKey', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    if (!isBuiltInLabMarkerKey(req.params.markerKey)) {
      return res.status(404).json({ error: 'Lab marker not found' });
    }
    const parsed = setLabMarkerNameBodySchema.safeParse(req.body);
    if (!parsed.success) return invalidBody(res, parsed.error);
    res.json(
      await setLabMarkerName(
        targetUserId,
        req.params.markerKey,
        parsed.data.display_name,
        authenticatedUserId
      )
    );
  } catch (error) {
    next(error);
  }
});

// DELETE /api/v2/lab-results/markers/names/:markerKey
router.delete('/markers/names/:markerKey', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    const deleted = await deleteLabMarkerName(
      targetUserId,
      req.params.markerKey,
      authenticatedUserId
    );
    if (!deleted)
      return res.status(404).json({ error: 'Lab marker name not found' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/markers/merge:
 *   post:
 *     summary: Merge lab markers into one
 *     description: Moves every result of the sources onto the target, deletes the sources that are the user's own markers, and saves each source as an alias of the target so later imports land there. Units are not converted. With dry_run nothing changes.
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/MergeLabMarkersInput'
 *     responses:
 *       200:
 *         description: What the merge did, or would do
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/MergeLabMarkersResponse'
 *       400:
 *         description: Invalid body, or a marker merged into itself
 *       404:
 *         description: A custom marker was not found
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// POST /api/v2/lab-results/markers/merge
router.post('/markers/merge', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    const parsed = mergeLabMarkersBodySchema.safeParse(req.body);
    if (!parsed.success) return invalidBody(res, parsed.error);
    const merged = await mergeLabMarkers(
      targetUserId,
      parsed.data,
      authenticatedUserId
    );
    if (!merged) return res.status(404).json({ error: 'Lab marker not found' });
    res.json(merged);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/markers/{id}:
 *   put:
 *     summary: Update a lab marker (send null to clear a bound)
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Marker id
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/LabMarkerUpdate'
 *     responses:
 *       200:
 *         description: The updated marker
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LabMarker'
 *       400:
 *         description: Invalid body, or a low bound above the high bound
 *       404:
 *         description: Marker not found
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// PUT /api/v2/lab-results/markers/:id
router.put('/markers/:id', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    if (!uuidSchema.safeParse(req.params.id).success) {
      return res.status(404).json({ error: 'Lab marker not found' });
    }
    const parsed = updateLabMarkerBodySchema.safeParse(req.body);
    if (!parsed.success) return invalidBody(res, parsed.error);
    const updated = await updateLabMarker(
      targetUserId,
      req.params.id,
      parsed.data,
      authenticatedUserId
    );
    if (!updated)
      return res.status(404).json({ error: 'Lab marker not found' });
    res.json(updated);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/markers/{id}:
 *   delete:
 *     summary: Delete a lab marker and all of its results
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Marker id
 *     responses:
 *       200:
 *         description: Deleted
 *       404:
 *         description: Marker not found
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// DELETE /api/v2/lab-results/markers/:id (also deletes the marker's results)
router.delete('/markers/:id', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    if (!uuidSchema.safeParse(req.params.id).success) {
      return res.status(404).json({ error: 'Lab marker not found' });
    }
    const deleted = await deleteLabMarker(
      targetUserId,
      req.params.id,
      authenticatedUserId
    );
    if (!deleted)
      return res.status(404).json({ error: 'Lab marker not found' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/latest:
 *   get:
 *     summary: Newest result of every marker the user has results for
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: One result per marker
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/LabResult'
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/lab-results/latest: the newest result of every marker
router.get('/latest', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    res.json(await listLatestLabResults(targetUserId, authenticatedUserId));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/entries:
 *   get:
 *     summary: List lab results, newest first
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: markerKey
 *         schema:
 *           type: string
 *         description: Built-in marker key such as hba1c (not with markerId)
 *       - in: query
 *         name: markerId
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Custom marker id (not with markerKey)
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 5000
 *           default: 1000
 *     responses:
 *       200:
 *         description: Results
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/LabResult'
 *       400:
 *         description: Invalid filter, or both markerKey and markerId
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/lab-results/entries?markerKey=|markerId=&startDate=&endDate=&limit=
router.get('/entries', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    const parsed = labResultListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: 'Invalid query', details: parsed.error.format() });
    }
    res.json(
      await listLabResults(targetUserId, parsed.data, authenticatedUserId)
    );
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/entries/{id}:
 *   get:
 *     summary: Get one lab result
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Result id
 *     responses:
 *       200:
 *         description: The result
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LabResult'
 *       404:
 *         description: Result not found
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// GET /api/v2/lab-results/entries/:id
router.get('/entries/:id', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    if (!uuidSchema.safeParse(req.params.id).success) {
      return res.status(404).json({ error: 'Lab result not found' });
    }
    const found = await getLabResultById(
      targetUserId,
      req.params.id,
      authenticatedUserId
    );
    if (!found) return res.status(404).json({ error: 'Lab result not found' });
    res.json(found);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/entries:
 *   post:
 *     summary: Add a lab result (several per marker per day are allowed)
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/LabResultInput'
 *     responses:
 *       201:
 *         description: The new result. With custom_marker_name, the marker is found or created in the same transaction.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LabResult'
 *       400:
 *         description: Invalid body, an unknown marker, or a low bound above the high bound
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// POST /api/v2/lab-results/entries
router.post('/entries', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    const parsed = createLabResultBodySchema.safeParse(req.body);
    if (!parsed.success) return invalidBody(res, parsed.error);
    const created = await createLabResult(
      targetUserId,
      parsed.data,
      authenticatedUserId
    );
    if (!created) {
      return res.status(400).json({ error: 'Unknown custom_marker_id' });
    }
    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/entries/{id}:
 *   put:
 *     summary: Update a lab result, or move it to another marker
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Result id
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/LabResultUpdate'
 *     responses:
 *       200:
 *         description: The updated result
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LabResult'
 *       409:
 *         description: Stale report revision or a change to a manual report’s shared date or lab
 *       400:
 *         description: Invalid body, or a range or value the database rejects
 *       404:
 *         description: Result not found, or the target marker is not the user's
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// PUT /api/v2/lab-results/entries/:id
router.put('/entries/:id', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    if (!uuidSchema.safeParse(req.params.id).success) {
      return res.status(404).json({ error: 'Lab result not found' });
    }
    const parsed = updateLabResultBodySchema.safeParse(req.body);
    if (!parsed.success) return invalidBody(res, parsed.error);
    const updated = await updateLabResult(
      targetUserId,
      req.params.id,
      parsed.data,
      authenticatedUserId
    );
    if (!updated)
      return res
        .status(404)
        .json({ error: 'Lab result or target marker not found' });
    res.json(updated);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/entries/{id}:
 *   delete:
 *     summary: Delete a lab result
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Result id
 *     responses:
 *       200:
 *         description: Deleted
 *       404:
 *         description: Result not found
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// DELETE /api/v2/lab-results/entries/:id
router.delete('/entries/:id', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    if (!uuidSchema.safeParse(req.params.id).success) {
      return res.status(404).json({ error: 'Lab result not found' });
    }
    const deleted = await deleteLabResult(
      targetUserId,
      req.params.id,
      authenticatedUserId
    );
    if (!deleted)
      return res.status(404).json({ error: 'Lab result not found' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/imports:
 *   post:
 *     summary: Save the reviewed results of one lab report
 *     description: >
 *       Saves a lab report and all of its results in one transaction. Each result
 *       is for a built-in marker (`marker_key`) or one of the user's own markers
 *       (`marker_name`, created when it is new) and keeps its own unit and range.
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ImportLabReportInput'
 *     responses:
 *       201:
 *         description: The saved report and its results. With a client_request_id for a current import, the report that key saved and its results as they are now (a result edited or deleted since shows that way); nothing is saved again.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ImportLabReportResponse'
 *       409:
 *         description: Request ID was retired or belongs to a different report origin
 *       400:
 *         description: Invalid body, an unknown marker, or a low bound above the high bound
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 *   delete:
 *     summary: Delete every imported report and its results
 *     description: >
 *       Results entered by hand are kept. A custom marker left with no results by
 *       the delete is deleted too.
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: How many reports, results and markers were deleted
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/DeleteLabImportsResponse'
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
/**
 * @swagger
 * /v2/lab-results/reports:
 *   post:
 *     summary: Save one manual lab report and all its results atomically
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateLabReportInput'
 *     responses:
 *       201:
 *         description: Report created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ImportLabReportResponse'
 *       200:
 *         description: Previously saved report for this request ID
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ImportLabReportResponse'
 *       400:
 *         description: Invalid header, result or custom marker
 *       403:
 *         description: Missing check-in permission
 *       409:
 *         description: Request ID unavailable for this operation
 */
router.post('/reports', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    const parsed = createLabReportBodySchema.safeParse(req.body);
    if (!parsed.success) return invalidBody(res, parsed.error);
    const { replayed, ...saved } = await createLabReport(
      targetUserId,
      parsed.data,
      authenticatedUserId
    );
    res.status(replayed ? 200 : 201).json(saved);
  } catch (error) {
    next(error);
  }
});

// POST /api/v2/lab-results/imports
router.post('/imports', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    const parsed = importLabReportBodySchema.safeParse(req.body);
    if (!parsed.success) return invalidBody(res, parsed.error);
    const saved = await importLabReport(
      targetUserId,
      parsed.data,
      authenticatedUserId
    );
    res.status(201).json(saved);
  } catch (error) {
    next(error);
  }
});

// DELETE /api/v2/lab-results/imports
router.delete('/imports', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    res.json(await deleteLabReports(targetUserId, null, authenticatedUserId));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/imports/{id}:
 *   delete:
 *     summary: Delete one imported report and the results it saved
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Report id
 *     responses:
 *       200:
 *         description: How many reports, results and markers were deleted
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/DeleteLabImportsResponse'
 *       403:
 *         description: Missing check-in permission
 *       404:
 *         description: Report not found
 *       500:
 *         description: Internal server error
 */
// DELETE /api/v2/lab-results/imports/:id
router.delete('/imports/:id', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    if (!uuidSchema.safeParse(req.params.id).success) {
      return res.status(404).json({ error: 'Lab report not found' });
    }
    const outcome = await deleteLabReports(
      targetUserId,
      req.params.id,
      authenticatedUserId
    );
    if (!outcome)
      return res.status(404).json({ error: 'Lab report not found' });
    res.json(outcome);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/entries:
 *   delete:
 *     summary: Delete every result of one built-in marker
 *     description: >
 *       For a built-in marker, which has no row of its own to delete. To delete a
 *       custom marker and its results, use `DELETE /markers/{id}`.
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: markerKey
 *         required: true
 *         schema:
 *           type: string
 *         description: Built-in marker key such as hba1c
 *     responses:
 *       200:
 *         description: How many results were deleted
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/DeleteMarkerResultsResponse'
 *       400:
 *         description: markerKey is missing or not a built-in marker
 *       403:
 *         description: Missing check-in permission
 *       500:
 *         description: Internal server error
 */
// DELETE /api/v2/lab-results/entries?markerKey=
router.delete('/entries', async (req, res, next) => {
  try {
    const { targetUserId, authenticatedUserId } = actingUsers(req);
    const markerKey =
      typeof req.query.markerKey === 'string' ? req.query.markerKey : '';
    if (!LAB_MARKER_PRESETS.some((preset) => preset.key === markerKey)) {
      return res
        .status(400)
        .json({ error: 'markerKey must be a built-in marker' });
    }
    const results = await deleteResultsForMarkerKey(
      targetUserId,
      markerKey,
      authenticatedUserId
    );
    res.json({ results });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/lab-results/reports:
 *   get:
 *     summary: List nonempty reports, newest collection first
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
 *       - in: query
 *         name: offset
 *         schema: { type: integer, minimum: 0, default: 0 }
 *     responses:
 *       200:
 *         description: One summary per report with the first three marker keys or custom IDs
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/LabReportSummary'
 *       400:
 *         description: Invalid pagination
 *       403:
 *         description: Missing check-in permission
 */
router.get('/reports', async (req, res) => {
  const parsed = labReportListQuerySchema.safeParse(req.query);
  if (!parsed.success) return invalidBody(res, parsed.error);
  const { targetUserId, authenticatedUserId } = actingUsers(req);
  res.json(
    await listLabReports(targetUserId, parsed.data, authenticatedUserId)
  );
});

/**
 * @swagger
 * /v2/lab-results/reports/{id}:
 *   parameters:
 *     - in: path
 *       name: id
 *       required: true
 *       schema: {type: string, format: uuid}
 *   get:
 *     summary: Read a complete report with ordered results
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       403:
 *         description: Missing check-in permission
 *       404:
 *         description: Report not found
 *       200:
 *         description: Report and its current results
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LabReportDetail'
 *   put:
 *     summary: Replace the ordered result set at the supplied revision. Omit a saved row to remove it.
 *     description: For an unchanged numeric value on a retained row, omit value_text to keep its qualifier or send null to clear it.
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/UpdateLabReport'
 *     responses:
 *       403:
 *         description: Missing check-in permission
 *       404:
 *         description: Report not found
 *       400:
 *         description: Invalid revision or measurements
 *       409:
 *         description: Report changed since it was opened
 *       200:
 *         description: Report and its current results
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LabReportDetail'
 *   delete:
 *     summary: Remove one report and all its results at the supplied revision
 *     tags: [Wellness & Metrics]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/DeleteLabReport'
 *     responses:
 *       403:
 *         description: Missing check-in permission
 *       404:
 *         description: Report not found
 *       400:
 *         description: Invalid revision or measurements
 *       409:
 *         description: Report changed since it was opened
 *       204:
 *         description: Report deleted
 */
const missingReport = (res: Response) =>
  res.status(404).json({ error: 'Lab report not found' });

router.get('/reports/:id', async (req, res) => {
  if (!uuidSchema.safeParse(req.params.id).success) return missingReport(res);
  const { targetUserId, authenticatedUserId } = actingUsers(req);
  const report = await getLabReport(
    targetUserId,
    req.params.id,
    authenticatedUserId
  );
  if (!report) return missingReport(res);
  res.json(report);
});

router.put('/reports/:id', async (req, res) => {
  if (!uuidSchema.safeParse(req.params.id).success) return missingReport(res);
  const parsed = updateLabReportBodySchema.safeParse(req.body);
  if (!parsed.success) return invalidBody(res, parsed.error);
  const { targetUserId, authenticatedUserId } = actingUsers(req);
  const report = await updateLabReport(
    targetUserId,
    req.params.id,
    parsed.data,
    authenticatedUserId
  );
  if (!report) return missingReport(res);
  res.json(report);
});

router.delete('/reports/:id', async (req, res) => {
  if (!uuidSchema.safeParse(req.params.id).success) return missingReport(res);
  const parsed = deleteLabReportBodySchema.safeParse(req.body);
  if (!parsed.success) return invalidBody(res, parsed.error);
  const { targetUserId, authenticatedUserId } = actingUsers(req);
  const deleted = await deleteLabReport(
    targetUserId,
    req.params.id,
    parsed.data.revision,
    authenticatedUserId
  );
  if (!deleted) return missingReport(res);
  res.sendStatus(204);
});

router.use(
  (
    error: unknown,
    _req: Request,
    res: Response,
    next: express.NextFunction
  ) => {
    if (error instanceof UnknownLabMarkerError) {
      return invalidBody(
        res,
        new z.ZodError([
          {
            code: 'custom',
            path: ['results', error.position, 'custom_marker_id'],
            message: 'Unknown custom marker',
          },
        ])
      );
    }
    next(error);
  }
);

export default router;
