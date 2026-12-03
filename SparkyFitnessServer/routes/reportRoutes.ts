import express from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authMiddleware.js';
import reportService from '../services/reportService.js';
import { canAccessUserData } from '../utils/permissionUtils.js';
const router = express.Router();
/**
 * @swagger
 * /reports:
 *   get:
 *     summary: Get comprehensive reports data
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema: { type: 'string', format: 'uuid' }
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *     responses:
 *       200:
 *         description: Reports data.
 */
router.get('/', authenticate, async (req, res, next) => {
  const { userId, startDate, endDate } = req.query;

  const targetUserId = userId || req.userId;
  if (!targetUserId || !startDate || !endDate) {
    return res.status(400).json({
      error:
        'Target User ID (explicit or context), start date, and end date are required.',
    });
  }
  // Permission check only if explicit userId is provided that is different from req.userId

  if (userId && userId !== req.userId) {
    const hasPermission = await { canAccessUserData }.canAccessUserData(
      userId,
      'reports',

      req.authenticatedUserId || req.userId
    );
    if (!hasPermission) {
      return res.status(403).json({
        error:
          'Forbidden: You do not have permission to view reports for this user.',
      });
    }
  }
  try {
    const reportData = await reportService.getReportsData(
      req.userId,
      targetUserId,
      startDate,
      endDate
    );
    res.status(200).json(reportData);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /reports/mini-nutrition-trends:
 *   get:
 *     summary: Get mini nutrition trends
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema: { type: 'string', format: 'uuid' }
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *     responses:
 *       200:
 *         description: Mini nutrition trends.
 */
router.get('/mini-nutrition-trends', authenticate, async (req, res, next) => {
  const { userId, startDate, endDate } = req.query;

  const targetUserId = userId || req.userId;
  if (!targetUserId || !startDate || !endDate) {
    return res.status(400).json({
      error: 'Target User ID, start date, and end date are required.',
    });
  }
  // Permission check if explicit userId provided

  if (userId && userId !== req.userId) {
    const hasPermission = await { canAccessUserData }.canAccessUserData(
      userId,
      'reports',

      req.authenticatedUserId || req.userId
    );
    if (!hasPermission) {
      return res.status(403).json({
        error:
          'Forbidden: You do not have permission to view reports for this user.',
      });
    }
  }
  try {
    const formattedResults = await reportService.getMiniNutritionTrends(
      req.userId,
      targetUserId,
      startDate,
      endDate
    );
    res.status(200).json(formattedResults);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /reports/nutrition-trends-with-goals:
 *   get:
 *     summary: Get nutrition trends with goals
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema: { type: 'string', format: 'uuid' }
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *     responses:
 *       200:
 *         description: Nutrition trends with goals.
 */
router.get(
  '/nutrition-trends-with-goals',
  authenticate,
  async (req, res, next) => {
    const { userId, startDate, endDate } = req.query;

    const targetUserId = userId || req.userId;
    if (!targetUserId || !startDate || !endDate) {
      return res.status(400).json({
        error: 'Target User ID, start date, and end date are required.',
      });
    }
    // Permission check if explicit userId provided

    if (userId && userId !== req.userId) {
      const hasPermission = await { canAccessUserData }.canAccessUserData(
        userId,
        'reports',

        req.authenticatedUserId || req.userId
      );
      if (!hasPermission) {
        return res.status(403).json({
          error:
            'Forbidden: You do not have permission to view reports for this user.',
        });
      }
    }
    try {
      const formattedResults = await reportService.getNutritionTrendsWithGoals(
        req.userId,
        targetUserId,
        startDate,
        endDate
      );
      res.status(200).json(formattedResults);
    } catch (error) {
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
 * /reports/exercise-dashboard:
 *   get:
 *     summary: Get exercise dashboard data
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         required: true
 *         schema: { type: 'string', format: 'uuid' }
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: 'string', format: 'date' }
 *       - in: query
 *         name: equipment
 *         schema: { type: 'string' }
 *       - in: query
 *         name: muscle
 *         schema: { type: 'string' }
 *       - in: query
 *         name: exercise
 *         schema: { type: 'string' }
 *     responses:
 *       200:
 *         description: Exercise dashboard data.
 */
router.get('/exercise-dashboard', authenticate, async (req, res, next) => {
  const { userId, startDate, endDate, equipment, muscle, exercise } = req.query;

  const targetUserId = userId || req.userId;
  if (!targetUserId || !startDate || !endDate) {
    return res.status(400).json({
      error: 'Target User ID, start date, and end date are required.',
    });
  }
  // Permission check if explicit userId provided

  if (userId && userId !== req.userId) {
    const hasPermission = await { canAccessUserData }.canAccessUserData(
      userId,
      'reports',

      req.authenticatedUserId || req.userId
    );
    if (!hasPermission) {
      return res.status(403).json({
        error:
          'Forbidden: You do not have permission to view reports for this user.',
      });
    }
  }
  try {
    const dashboardData = await reportService.getExerciseDashboardData(
      req.userId,
      targetUserId,
      startDate,
      endDate,
      equipment,
      muscle,
      exercise
    );
    res.status(200).json(dashboardData);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /reports/training-consistency:
 *   get:
 *     summary: Get training consistency (training days, weekly streak, weekly sets per muscle)
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: Training consistency over the last 26 weeks.
 */
router.get('/training-consistency', authenticate, async (req, res, next) => {
  const parsedQuery = z
    .object({ userId: z.string().uuid().optional() })
    .safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json({ error: 'userId must be a valid UUID.' });
  }
  const { userId } = parsedQuery.data;
  const targetUserId = userId || req.userId;
  if (!targetUserId) {
    return res.status(400).json({ error: 'Target User ID is required.' });
  }
  if (userId && userId !== req.userId) {
    const hasPermission = await canAccessUserData(
      userId,
      'reports',
      req.authenticatedUserId || req.userId
    );
    if (!hasPermission) {
      return res.status(403).json({
        error:
          'Forbidden: You do not have permission to view reports for this user.',
      });
    }
  }
  try {
    const data = await reportService.getTrainingConsistency(
      req.userId,
      String(targetUserId)
    );
    res.status(200).json(data);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /reports/strength-volume:
 *   get:
 *     summary: Get weekly hard sets per muscle (this and last week) against a target range, and a deload suggestion
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: Read-only; nothing is changed by the suggestion.
 */
router.get('/strength-volume', authenticate, async (req, res, next) => {
  const parsedQuery = z
    .object({ userId: z.string().uuid().optional() })
    .safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json({ error: 'userId must be a valid UUID.' });
  }
  const { userId } = parsedQuery.data;
  const targetUserId = userId || req.userId;
  if (!targetUserId) {
    return res.status(400).json({ error: 'Target User ID is required.' });
  }
  const actorId = req.authenticatedUserId || req.userId;
  // Checked against the effective target, not only an explicit userId: a
  // delegate acting as another user (req.userId) has the reports permission
  // verified too, while reading one's own data stays allowed.
  if (targetUserId !== actorId) {
    const hasPermission = await canAccessUserData(
      targetUserId,
      'reports',
      actorId
    );
    if (!hasPermission) {
      return res.status(403).json({
        error:
          'Forbidden: You do not have permission to view reports for this user.',
      });
    }
  }
  try {
    const data = await reportService.getStrengthVolume(
      req.userId,
      String(targetUserId)
    );
    res.status(200).json(data);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /reports/training-load:
 *   get:
 *     summary: Get training load (last 7 days against the 4-week average)
 *     tags: [AI & Insights]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: userId
 *         schema: { type: 'string', format: 'uuid' }
 *     responses:
 *       200:
 *         description: Weekly load, acute/chronic ratio, status and a rest hint.
 */
router.get('/training-load', authenticate, async (req, res, next) => {
  const parsedQuery = z
    .object({ userId: z.string().uuid().optional() })
    .safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json({ error: 'userId must be a valid UUID.' });
  }
  const { userId } = parsedQuery.data;
  const targetUserId = userId || req.userId;
  if (!targetUserId) {
    return res.status(400).json({ error: 'Target User ID is required.' });
  }
  if (userId && userId !== req.userId) {
    const hasPermission = await canAccessUserData(
      userId,
      'reports',
      req.authenticatedUserId || req.userId
    );
    if (!hasPermission) {
      return res.status(403).json({
        error:
          'Forbidden: You do not have permission to view reports for this user.',
      });
    }
  }
  try {
    const data = await reportService.getTrainingLoad(
      req.userId,
      String(targetUserId)
    );
    res.status(200).json(data);
  } catch (error) {
    next(error);
  }
});
export default router;
