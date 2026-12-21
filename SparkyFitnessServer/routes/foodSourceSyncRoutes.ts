import express from 'express';
import { authenticate } from '../middleware/authMiddleware.js';
import { createFoodSourceSyncRequestSchema } from '@workspace/shared';
import foodSourceSyncService from '../services/foodSourceSyncService.js';

const router = express.Router();
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidJobId(jobId: unknown): jobId is string {
  return typeof jobId === 'string' && UUID_RE.test(jobId);
}

function errorStatus(error: unknown): number | null {
  if (error && typeof error === 'object') {
    const record = error as { status?: unknown; name?: unknown };
    if (typeof record.status === 'number') return record.status;
    if (record.name === 'ValidationError') return 400;
  }
  return null;
}

router.post('/', authenticate, async (req, res, next) => {
  const parsed = createFoodSourceSyncRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid sync request.',
      details: parsed.error.flatten(),
    });
  }
  try {
    const result = await foodSourceSyncService.startFoodSourceSync(req.userId, {
      foodIds: parsed.data.food_ids,
      updateDiaryEntries: parsed.data.update_diary_entries,
      syncDiaryPhotos: parsed.data.sync_diary_photos,
    });
    const status = result.already_active ? 200 : 202;
    res.status(status).json(result);
  } catch (error) {
    if (errorStatus(error) === 400) {
      return res.status(400).json({ error: (error as Error).message });
    }
    next(error);
  }
});

router.get('/active', authenticate, async (req, res, next) => {
  try {
    const result = await foodSourceSyncService.getActiveFoodSourceSync(
      req.userId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});

router.get('/:jobId', authenticate, async (req, res, next) => {
  if (!isValidJobId(req.params.jobId)) {
    return res.status(404).json({ error: 'Food source sync job not found.' });
  }
  try {
    const result = await foodSourceSyncService.getFoodSourceSyncJob(
      req.userId,
      req.params.jobId
    );
    res.status(200).json(result);
  } catch (error) {
    if (errorStatus(error) === 404) {
      return res.status(404).json({ error: (error as Error).message });
    }
    next(error);
  }
});

router.post('/:jobId/cancel', authenticate, async (req, res, next) => {
  if (!isValidJobId(req.params.jobId)) {
    return res.status(404).json({ error: 'Food source sync job not found.' });
  }
  try {
    const result = await foodSourceSyncService.cancelFoodSourceSync(
      req.userId,
      req.params.jobId
    );
    res.status(200).json(result);
  } catch (error) {
    if (errorStatus(error) === 404) {
      return res.status(404).json({ error: (error as Error).message });
    }
    next(error);
  }
});

export default router;
