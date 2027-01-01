import express, { type NextFunction, type Response } from 'express';
import {
  changeSeasonBlocksBodySchema,
  createSeasonPlanBodySchema,
  startSeasonBlockBodySchema,
} from '@workspace/shared';
import { createRequireSelfActor } from '../../middleware/requireSelfMiddleware.js';
import { CustomRunProgramLimitError } from '../../models/runProgramRepository.js';
import seasonPlanService, {
  SeasonBlockChangedError,
  SeasonBlocksDoNotFitError,
  SeasonNotPossibleError,
} from '../../services/seasonPlanService.js';

/**
 * A season: blocks of training that lead up to a race. Owner-only, like the
 * run program each block turns into.
 */
const router = express.Router();

router.use(
  createRequireSelfActor({
    action: 'a season plan action',
    message: 'Forbidden: only the owner can plan their season.',
  })
);

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.param('id', (_req, res, next, id: string) => {
  if (!UUID_PATTERN.test(id)) {
    return res.status(404).json({ error: 'Block not found' });
  }
  next();
});

function refuse(error: unknown, res: Response, next: NextFunction) {
  if (error instanceof SeasonNotPossibleError) {
    const { problem, minWeeks, earliestRaceDay } = error.plan;
    return res.status(400).json({
      error: error.message,
      problem,
      min_weeks: minWeeks,
      earliest_race_date: earliestRaceDay,
    });
  }
  if (error instanceof SeasonBlocksDoNotFitError) {
    return res.status(400).json({ error: error.message, problem: 'tooShort' });
  }
  if (error instanceof CustomRunProgramLimitError) {
    return res
      .status(400)
      .json({ error: 'You have the most programs you can keep' });
  }
  if (error instanceof SeasonBlockChangedError) {
    return res.status(409).json({ error: error.message });
  }
  next(error);
}

const invalid = (res: Response, details: unknown) =>
  res.status(400).json({ error: 'Invalid request body', details });

/**
 * @swagger
 * /v2/season-plan:
 *   get:
 *     summary: Get the season plan
 *     description: The blocks that lead up to the race with their status, what to start a new plan from, and the rotating lifting plan whose days a block sets.
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: The season, or null.
 *       403:
 *         description: Not the person's own account.
 *   post:
 *     summary: Plan a season
 *     description: Works back from race day and saves the blocks, in place of the season there is. With blocks of the person's own choice in the body, those are saved instead. Also sets the race in the running goals. Starts nothing.
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: The season.
 *       400:
 *         description: Invalid body, too little time before the race, blocks that do not fit or fewer than two days to run.
 *       403:
 *         description: Not the person's own account.
 *   delete:
 *     summary: Remove the season plan
 *     description: A program that was already started keeps running.
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: Removed.
 *       403:
 *         description: Not the person's own account.
 */
router.get('/', async (req, res, next) => {
  try {
    res.json(await seasonPlanService.getSeasonPlan(req.userId));
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  const parsed = createSeasonPlanBodySchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error.format());
  try {
    res.json(await seasonPlanService.createSeasonPlan(req.userId, parsed.data));
  } catch (error) {
    refuse(error, res, next);
  }
});

router.delete('/', async (req, res, next) => {
  try {
    res.json(await seasonPlanService.deleteSeasonPlan(req.userId));
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/season-plan/blocks:
 *   put:
 *     summary: Change the blocks still to come
 *     description: Their programs, first days, run and lifting days, and which there are. Blocks that were started or skipped stay. How long a block takes follows from its program; one that would overlap is moved.
 *     tags: [Exercise]
 *     responses:
 *       200:
 *         description: The season.
 *       400:
 *         description: Invalid body, or the blocks do not fit before the race.
 *       409:
 *         description: A block was started, skipped or changed since.
 * /v2/season-plan/blocks/{id}/start:
 *   post:
 *     summary: Start the next block
 *     description: Its program takes the place of the run program and its lifting days are set on the one active rotating plan.
 *     tags: [Exercise]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: The season, and what became of the lifting days.
 *       400:
 *         description: Invalid body, or no room for another program of their own.
 *       409:
 *         description: It is not the next block waiting.
 * /v2/season-plan/blocks/{id}/skip:
 *   post:
 *     summary: Skip the next block; the race block cannot be skipped
 *     tags: [Exercise]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: The season.
 *       409:
 *         description: It is not the next block waiting.
 */
router.put('/blocks', async (req, res, next) => {
  const parsed = changeSeasonBlocksBodySchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error.format());
  try {
    res.json(
      await seasonPlanService.changeSeasonBlocks(req.userId, parsed.data)
    );
  } catch (error) {
    refuse(error, res, next);
  }
});

router.post('/blocks/:id/start', async (req, res, next) => {
  const parsed = startSeasonBlockBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error.format());
  try {
    res.json(
      await seasonPlanService.startSeasonBlock(
        req.userId,
        req.params.id,
        parsed.data
      )
    );
  } catch (error) {
    refuse(error, res, next);
  }
});

router.post('/blocks/:id/skip', async (req, res, next) => {
  try {
    res.json(
      await seasonPlanService.skipSeasonBlock(req.userId, req.params.id)
    );
  } catch (error) {
    refuse(error, res, next);
  }
});

export default router;
