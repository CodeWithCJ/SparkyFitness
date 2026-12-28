import express from 'express';
import {
  applyTrainingWeekBodySchema,
  suggestTrainingWeekBodySchema,
  type SuggestTrainingWeekResponse,
} from '@workspace/shared';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import trainingPlannerService, {
  TrainingWeekChangedError,
} from '../../services/trainingPlannerService.js';

/**
 * Better lifting days for the weeks ahead. Owner-only: the suggestion is
 * weighed against the person's run program, which is personal, and applying it
 * changes their plan.
 */
const router = express.Router();

router.use(
  createRequireSelfActor({
    action: 'a training planner action',
    message: 'Forbidden: only the owner can plan their training week.',
  })
);

/**
 * @swagger
 * /v2/training-planner/suggest:
 *   post:
 *     summary: Suggest better lifting days for the next four weeks
 *     description: 'Tries every set of lifting days of one active workout plan against the run program and returns the one with the fewest clashes, with the week before and after. Changes nothing. `{ suggestion: null }` when no plan is running.'
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: The suggestion, or null.
 *       400:
 *         description: Invalid body.
 *       403:
 *         description: Not the person's own account.
 */
router.post('/suggest', async (req, res, next) => {
  const parsed = suggestTrainingWeekBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid request body',
      details: parsed.error.format(),
    });
  }
  try {
    const body: SuggestTrainingWeekResponse = {
      suggestion: await trainingPlannerService.suggestTrainingWeek(
        req.userId,
        parsed.data.planId
      ),
    };
    res.json(body);
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/training-planner/apply:
 *   post:
 *     summary: Apply suggested lifting days
 *     description: Moves the plan's days as suggested. Exercises, sets and weights stay as they are.
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: When the plan was saved, for an undo.
 *       400:
 *         description: Invalid body.
 *       403:
 *         description: Not the person's own account.
 *       409:
 *         description: The plan or the run program changed since the suggestion.
 * /v2/training-planner/undo:
 *   post:
 *     summary: Undo applied lifting days
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: When the plan was saved.
 *       400:
 *         description: Invalid body.
 *       403:
 *         description: Not the person's own account.
 *       409:
 *         description: The plan changed since it was applied.
 */
for (const [path, action] of [
  ['/apply', 'applyTrainingWeek'],
  ['/undo', 'undoTrainingWeek'],
] as const) {
  router.post(path, async (req, res, next) => {
    const parsed = applyTrainingWeekBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: parsed.error.format(),
      });
    }
    try {
      res.json(await trainingPlannerService[action](req.userId, parsed.data));
    } catch (error) {
      if (error instanceof TrainingWeekChangedError) {
        return res.status(409).json({ error: error.message });
      }
      next(error);
    }
  });
}

export default router;
