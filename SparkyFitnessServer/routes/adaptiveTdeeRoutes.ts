import express from 'express';
import { authenticate } from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import { makeIpRateLimit } from '../middleware/ipRateLimit.js';
import adaptiveTdeeService from '../services/AdaptiveTdeeService.js';
import { getAdaptiveTdeeRange } from '../services/adaptiveTdeeRangeService.js';
import { adaptiveTdeeRangeQuerySchema } from '@workspace/shared';
const router = express.Router();
/**
 * @swagger
 * /adaptive-tdee:
 *   get:
 *     summary: Get adaptive TDEE calculation
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Adaptive TDEE details.
 *       403:
 *         description: The caller has no check-in read access for this user.
 */
router.get(
  '/',
  authenticate,
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    try {
      const { date } = req.query;
      const dateParam = typeof date === 'string' ? date : null;
      const result = await adaptiveTdeeService.calculateAdaptiveTdee(
        req.userId,
        dateParam
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /adaptive-tdee/range:
 *   get:
 *     summary: Get the adaptive TDEE estimate across a date range
 *     description: >
 *       One row per day (or per week for a range over 186 days) of what
 *       GET /adaptive-tdee would have answered that day, for the expenditure
 *       history chart. Nothing is stored; each day is worked out from the logs
 *       and the calorie settings in force on it.
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: granularity
 *         schema:
 *           type: string
 *           enum: [auto, daily, weekly]
 *           default: auto
 *     responses:
 *       200:
 *         description: The granularity used and one row per sampled day.
 *       400:
 *         description: Missing or invalid dates, an inverted range, or one over 1830 days.
 *       403:
 *         description: The caller has no check-in read access for this user.
 */
router.get(
  '/range',
  authenticate,
  // Each request recomputes the estimate for every sampled day, so it has its own per-address cap.
  makeIpRateLimit('adaptive-tdee-range', 120, 60_000),
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    try {
      const parsed = adaptiveTdeeRangeQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues.map((issue) => issue.message).join(', '),
        });
        return;
      }
      res.status(200).json(await getAdaptiveTdeeRange(req.userId, parsed.data));
    } catch (error) {
      next(error);
    }
  }
);

export default router;
