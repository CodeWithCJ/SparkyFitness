import express from 'express';
import {
  addHybridRaceTemplateRequestSchema,
  hybridRaceLastAttemptRequestSchema,
} from '@workspace/shared';
import requireSelfActor from '../../middleware/requireSelfMiddleware.js';
import {
  addHybridRaceTemplate,
  findLastAttempt,
} from '../../services/hybridRaceService.js';

/**
 * Hybrid race templates and comparison. The templates are `hybridRaceParts`
 * in `@workspace/shared`. Owner-only, like the runner routines.
 */
const router = express.Router();

router.use(requireSelfActor);

/**
 * @swagger
 * /v2/hybrid-race/templates:
 *   post:
 *     summary: Make a workout preset from a race template
 *     tags: [Exercise]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [template, division, name]
 *             properties:
 *               template:
 *                 type: string
 *                 enum: [full, half, single]
 *               division:
 *                 type: string
 *                 enum: [women_open, men_open, women_pro, men_pro]
 *               station:
 *                 type: string
 *               name:
 *                 type: string
 *     responses:
 *       201:
 *         description: The new preset.
 *       400:
 *         description: Invalid body.
 */
router.post('/templates', async (req, res, next) => {
  try {
    const parsed = addHybridRaceTemplateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid race template.',
        details: parsed.error.flatten(),
      });
    }
    res.status(201).json(await addHybridRaceTemplate(req.userId, parsed.data));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/hybrid-race/last-attempt:
 *   post:
 *     summary: The last finished split-clock workout with the same parts
 *     tags: [Exercise]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [partNames]
 *             properties:
 *               partNames:
 *                 type: array
 *                 items:
 *                   type: string
 *               beforeSessionId:
 *                 type: string
 *                 description: Only workouts older than this one count as a previous attempt.
 *     responses:
 *       200:
 *         description: The attempt's splits, or null.
 *       400:
 *         description: Invalid body.
 */
router.post('/last-attempt', async (req, res, next) => {
  try {
    const parsed = hybridRaceLastAttemptRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request.',
        details: parsed.error.flatten(),
      });
    }
    res.status(200).json(await findLastAttempt(req.userId, parsed.data));
  } catch (error) {
    next(error);
  }
});

export default router;
