import express from 'express';
import { parseISO } from 'date-fns';
import { authenticate } from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import goalService from '../services/goalService.js';
const router = express.Router();
const STRICT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_GOAL_RANGE_MS = 366 * 24 * 60 * 60 * 1000;
/**
 * @swagger
 * /goals/by-date/{date}:
 *   get:
 *     summary: Get goals for a specific date
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: date
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: User goals for the specified date.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/UserGoal'
 */
router.get(
  '/by-date/:date',
  authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    const { date } = req.params;
    const adjust = req.query.adjust === 'true';
    if (typeof date !== 'string' || !STRICT_DATE_RE.test(date)) {
      return res
        .status(400)
        .json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    }
    const parsedStart = parseISO(date);
    if (Number.isNaN(+parsedStart)) {
      return res.status(400).json({ error: 'Invalid date.' });
    }
    if (end_date !== undefined) {
      if (typeof end_date !== 'string' || !STRICT_DATE_RE.test(end_date)) {
        return res
          .status(400)
          .json({ error: 'Invalid end_date format. Use YYYY-MM-DD.' });
      }
      const parsedEnd = parseISO(end_date);
      if (
        Number.isNaN(+parsedEnd) ||
        +parsedEnd < +parsedStart ||
        +parsedEnd - +parsedStart > MAX_GOAL_RANGE_MS
      ) {
        return res
          .status(400)
          .json({ error: 'Invalid or overly large goal date range.' });
      }
    }
    try {
      const goals = await goalService.getUserGoals(
        req.userId,
        date,
        undefined,
        adjust
      );
      res.status(200).json(goals);
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error?.statusCode === 400) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(400).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /goals/for-date:
 *   get:
 *     summary: Get goals for a date (query param)
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: date
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: User goals for the specified date.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/UserGoal'
 */
router.get(
  '/for-date',
  authenticate,
  checkPermissionMiddleware('diary'),
  async (req, res, next) => {
    const { date, userId, end_date, adjust } = req.query; // Check for userId in query (for backward compatibility if needed, but middleware handles it)
    const shouldAdjust = adjust === 'true';
    if (typeof date !== 'string' || !STRICT_DATE_RE.test(date)) {
      return res
        .status(400)
        .json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    }
    const parsedStart = parseISO(date);
    if (Number.isNaN(+parsedStart)) {
      return res.status(400).json({ error: 'Invalid date.' });
    }
    if (end_date !== undefined) {
      if (typeof end_date !== 'string' || !STRICT_DATE_RE.test(end_date)) {
        return res
          .status(400)
          .json({ error: 'Invalid end_date format. Use YYYY-MM-DD.' });
      }
      const parsedEnd = parseISO(end_date);
      if (
        Number.isNaN(+parsedEnd) ||
        +parsedEnd < +parsedStart ||
        +parsedEnd - +parsedStart > MAX_GOAL_RANGE_MS
      ) {
        return res
          .status(400)
          .json({ error: 'Invalid or overly large goal date range.' });
      }
    }
    // Determine target user

    const targetUserId = userId || req.userId;
    try {
      if (end_date) {
        const goals = await goalService.getUserGoalsForRange(
          targetUserId as string,
          date as string,
          end_date as string,
          shouldAdjust
        );
        res.status(200).json(goals);
      } else {
        const goals = await goalService.getUserGoals(
          targetUserId as string,
          date as string,
          undefined,
          shouldAdjust
        );
        res.status(200).json(goals);
      }
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error?.statusCode === 400) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(400).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /goals/manage-timeline:
 *   post:
 *     summary: Manage goal timeline (upsert goals over a range)
 *     tags: [Goals & Personalization]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               p_start_date: { type: 'string', format: 'date' }
 *               p_end_date: { type: 'string', format: 'date', nullable: true }
 *               calories: { type: 'number' }
 *               # ... other goal fields ...
 *             required: [p_start_date]
 *     responses:
 *       200:
 *         description: Timeline managed successfully.
 */
router.post('/manage-timeline', authenticate, async (req, res, next) => {
  const authenticatedUserId = req.userId;
  const goalData = req.body;
  if (!goalData.p_start_date) {
    return res.status(400).json({ error: 'Start date is required.' });
  }
  try {
    const result = await goalService.manageGoalTimeline(
      authenticatedUserId,
      goalData
    );
    res.status(200).json(result);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
export default router;
