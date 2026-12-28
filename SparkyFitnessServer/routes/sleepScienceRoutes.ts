import express from 'express';
import sleepScienceService from '../services/sleepScienceService.js';
import { log } from '../config/logging.js';
import { authenticate } from '../middleware/authMiddleware.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { isDayString, todayInZone } from '@workspace/shared';
const router = express.Router();
/**
 * @swagger
 * tags:
 *   name: SleepScience
 *   description: Sleep science endpoints (MCTQ, sleep debt, energy curve, chronotype)
 */
/**
 * @swagger
 * /sleep-science/sleep-debt:
 *   get:
 *     summary: Get current sleep debt with 14-day breakdown
 *     tags: [SleepScience]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: targetUserId
 *         schema:
 *           type: string
 *         description: Optional user ID for family access
 *     responses:
 *       200:
 *         description: Sleep debt data
 */
router.get(
  '/sleep-debt',
  authenticate,
  checkPermissionMiddleware('reports'),
  async (req, res, next) => {
    try {
      const target = req.query.targetUserId;
      if (target !== undefined && typeof target !== 'string') {
        res.status(400).json({ error: 'Expected a single targetUserId.' });
        return;
      }
      const targetUserId =
        target && target !== 'undefined' ? target : req.userId;
      const data = await sleepScienceService.calculateSleepDebt(targetUserId);
      res.status(200).json(data);
    } catch (error) {
      log('error', 'Error calculating sleep debt:', error);
      next(error);
    }
  }
);
/**
 * @swagger
 * /sleep-science/calculate-baseline:
 *   post:
 *     summary: Calculate and persist MCTQ baseline sleep need
 *     tags: [SleepScience]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               windowDays:
 *                 type: number
 *                 default: 90
 *     responses:
 *       200:
 *         description: MCTQ calculation result
 */
router.post(
  '/calculate-baseline',
  authenticate,
  // Writes checkin-tier tables (sleep_need_calculations, daily_sleep_need), so
  // it must require the checkin permission, not the weaker reports tier.
  checkPermissionMiddleware('checkin'),
  async (req, res, next) => {
    try {
      const userId = req.userId;
      const windowDays = req.body.windowDays || 90;
      const tz = await loadUserTimezone(userId);
      const result = await sleepScienceService.calculateBaseline(
        userId,
        windowDays,
        tz
      );
      res.status(200).json(result);
    } catch (error) {
      log('error', 'Error calculating baseline:', error);
      next(error);
    }
  }
);
/**
 * @swagger
 * /sleep-science/mctq-stats:
 *   get:
 *     summary: Get MCTQ statistics and calculation history
 *     tags: [SleepScience]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: targetUserId
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: MCTQ stats
 */
router.get(
  '/mctq-stats',
  authenticate,
  checkPermissionMiddleware('reports'),
  async (req, res, next) => {
    try {
      const targetUserId =
        req.query.targetUserId && req.query.targetUserId !== 'undefined'
          ? req.query.targetUserId
          : req.userId;
      const data = await sleepScienceService.getMCTQStats(targetUserId);
      res.status(200).json(data);
    } catch (error) {
      log('error', 'Error getting MCTQ stats:', error);
      next(error);
    }
  }
);
/**
 * @swagger
 * /sleep-science/daily-need:
 *   get:
 *     summary: Get dynamic daily sleep need (WHOOP-style decomposition)
 *     tags: [SleepScience]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: date
 *         schema:
 *           type: string
 *           format: date
 *         description: Target date (defaults to today)
 *       - in: query
 *         name: targetUserId
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Daily sleep need breakdown
 */
router.get(
  '/daily-need',
  authenticate,
  checkPermissionMiddleware('reports'),
  async (req, res, next) => {
    try {
      const target = req.query.targetUserId;
      if (target !== undefined && typeof target !== 'string') {
        res.status(400).json({ error: 'Expected a single targetUserId.' });
        return;
      }
      const targetUserId =
        target && target !== 'undefined' ? target : req.userId;
      const tz = await loadUserTimezone(targetUserId);
      const date =
        typeof req.query.date === 'string' && req.query.date
          ? req.query.date
          : todayInZone(tz);
      const data = await sleepScienceService.getDailyNeed(targetUserId, date);
      res.status(200).json(data);
    } catch (error) {
      log('error', 'Error getting daily need:', error);
      next(error);
    }
  }
);
/**
 * @swagger
 * /sleep-science/bedtime:
 *   get:
 *     summary: Get the suggested bedtime for a night and what it is based on
 *     tags: [SleepScience]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: date
 *         schema:
 *           type: string
 *           format: date
 *         description: Day the night starts on (defaults to today)
 *       - in: query
 *         name: targetUserId
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Suggested bedtime, or a reason why there is none yet
 */
router.get(
  '/bedtime',
  authenticate,
  checkPermissionMiddleware('reports'),
  async (req, res, next) => {
    try {
      const target = req.query.targetUserId;
      if (target !== undefined && typeof target !== 'string') {
        res.status(400).json({ error: 'Expected a single targetUserId.' });
        return;
      }
      const date = req.query.date;
      if (
        date !== undefined &&
        (typeof date !== 'string' || !isDayString(date))
      ) {
        res.status(400).json({ error: 'Expected date as YYYY-MM-DD.' });
        return;
      }
      const targetUserId =
        target && target !== 'undefined' ? target : req.userId;
      const today = todayInZone(await loadUserTimezone(targetUserId));
      // The calculation needs a few nights around today; a far date would only
      // widen the history read.
      if (
        date !== undefined &&
        Math.abs(Date.parse(date) - Date.parse(today)) > 7 * 86_400_000
      ) {
        res.status(400).json({ error: 'Expected a date within 7 days.' });
        return;
      }
      const data = await sleepScienceService.getBedtime(
        targetUserId,
        date ?? today
      );
      res.status(200).json(data);
    } catch (error) {
      log('error', 'Error getting bedtime guidance:', error);
      next(error);
    }
  }
);
/**
 * @swagger
 * /sleep-science/energy-curve:
 *   get:
 *     summary: Get 24-hour energy curve (Two-Process Model)
 *     tags: [SleepScience]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: targetUserId
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 96-point energy curve with zones
 */
router.get(
  '/energy-curve',
  authenticate,
  checkPermissionMiddleware('reports'),
  async (req, res, next) => {
    try {
      const targetUserId =
        req.query.targetUserId && req.query.targetUserId !== 'undefined'
          ? req.query.targetUserId
          : req.userId;
      const data = await sleepScienceService.getEnergyCurve(targetUserId);
      res.status(200).json(data);
    } catch (error) {
      log('error', 'Error generating energy curve:', error);
      next(error);
    }
  }
);
/**
 * @swagger
 * /sleep-science/chronotype:
 *   get:
 *     summary: Get chronotype analysis
 *     tags: [SleepScience]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: targetUserId
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Chronotype classification and circadian markers
 */
router.get(
  '/chronotype',
  authenticate,
  checkPermissionMiddleware('reports'),
  async (req, res, next) => {
    try {
      const targetUserId =
        req.query.targetUserId && req.query.targetUserId !== 'undefined'
          ? req.query.targetUserId
          : req.userId;
      const data = await sleepScienceService.getChronotype(targetUserId);
      res.status(200).json(data);
    } catch (error) {
      log('error', 'Error getting chronotype:', error);
      next(error);
    }
  }
);
/**
 * @swagger
 * /sleep-science/data-sufficiency:
 *   get:
 *     summary: Check if enough sleep data exists for MCTQ calculation
 *     tags: [SleepScience]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: targetUserId
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Data sufficiency assessment
 */
router.get(
  '/data-sufficiency',
  authenticate,
  checkPermissionMiddleware('reports'),
  async (req, res, next) => {
    try {
      const targetUserId =
        req.query.targetUserId && req.query.targetUserId !== 'undefined'
          ? req.query.targetUserId
          : req.userId;
      const data = await sleepScienceService.checkDataSufficiency(targetUserId);
      res.status(200).json(data);
    } catch (error) {
      log('error', 'Error checking data sufficiency:', error);
      next(error);
    }
  }
);
export default router;
