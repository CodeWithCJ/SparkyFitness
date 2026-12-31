import express from 'express';
import { activityMapQuerySchema } from '@workspace/shared';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import { getActivityMap } from '../../services/activityMapService.js';

/**
 * The map of everywhere a person has recorded a GPS activity. It shows where
 * they live, so it is owner-only: a delegated context is refused whatever
 * permissions it holds.
 */
const router = express.Router();

router.use(
  createRequireSelfActor({
    action: 'to read the activity map',
    message: 'Forbidden: the activity map is only available to its owner.',
  })
);

/**
 * @swagger
 * /v2/activity-map:
 *   get:
 *     summary: Get the lines of every GPS activity
 *     description: Returns thinned route lines for the signed-in person's own activities, newest first, in pages. Full tracks are never sent, and a linked duplicate is left out. Refused while acting on behalf of someone else.
 *     tags: [Exercise]
 *     parameters:
 *       - in: query
 *         name: from
 *         schema: { type: string, format: date }
 *         description: First day to include.
 *       - in: query
 *         name: to
 *         schema: { type: string, format: date }
 *         description: Last day to include.
 *       - in: query
 *         name: sport
 *         schema: { type: string }
 *         description: One sport, such as running or cycling.
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *         description: next_cursor of the previous page.
 *     responses:
 *       200:
 *         description: One page of activities with their encoded lines, and the cursor of the next page.
 *       400:
 *         description: Invalid query.
 *       403:
 *         description: Acting on behalf of someone else.
 */
router.get('/', async (req, res, next) => {
  try {
    const parsed = activityMapQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid query',
        details: parsed.error.format(),
      });
    }
    res.json(await getActivityMap(req.userId, parsed.data));
  } catch (error) {
    next(error);
  }
});

export default router;
