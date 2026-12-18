import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { authenticate } from '../middleware/authMiddleware.js';
import mealPlanTemplateService from '../services/mealPlanTemplateService.js';
import { MealPlanTemplateBodySchema } from '../schemas/mealPlanTemplateSchemas.js';
import { ValidationError } from '../utils/errors.js';
import { getClientIp } from '../utils/clientIp.js';
const router = express.Router();
const mealPlanRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});
router.use(mealPlanRateLimiter);

function assertPlanDates(body: unknown) {
  const parsed = MealPlanTemplateBodySchema.safeParse(body);
  if (!parsed.success)
    throw new ValidationError(parsed.error.issues[0].message);
}
// --- Meal Plan Template Routes ---
/**
 * @swagger
 * /meal-plan-templates:
 *   post:
 *     summary: Create a new meal plan template
 *     tags: [Nutrition & Meals]
 *     description: Creates a new meal plan template for the authenticated user.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/MealPlanTemplate'
 *     responses:
 *       201:
 *         description: The meal plan template was created successfully.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/MealPlanTemplate'
 *       403:
 *         description: User does not have permission to create a meal plan template.
 */
router.post('/', authenticate, async (req, res, next) => {
  try {
    assertPlanDates(req.body);
    const newPlan = await mealPlanTemplateService.createMealPlanTemplate(
      req.userId,
      req.body
    );
    res.status(201).json(newPlan);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /meal-plan-templates:
 *   get:
 *     summary: Get all meal plan templates for a user
 *     tags: [Nutrition & Meals]
 *     description: Retrieves all meal plan templates owned by the authenticated user.
 *     responses:
 *       200:
 *         description: A list of meal plan templates.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/MealPlanTemplate'
 *       403:
 *         description: User does not have permission to access this resource.
 */
router.get('/', authenticate, async (req, res, next) => {
  try {
    const plans = await mealPlanTemplateService.getMealPlanTemplates(
      req.userId
    );
    res.status(200).json(plans);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /meal-plan-templates/{id}:
 *   put:
 *     summary: Update a meal plan template
 *     tags: [Nutrition & Meals]
 *     description: Updates an existing meal plan template.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the meal plan template to update.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/MealPlanTemplate'
 *     responses:
 *       200:
 *         description: The meal plan template was updated successfully.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/MealPlanTemplate'
 *       403:
 *         description: User does not have permission to update this meal plan template.
 *       404:
 *         description: Meal plan template not found.
 */
router.put('/:id', authenticate, async (req, res, next) => {
  try {
    assertPlanDates(req.body);
    const updatedPlan = await mealPlanTemplateService.updateMealPlanTemplate(
      req.params.id,
      req.userId,
      req.body
    );
    res.status(200).json(updatedPlan);
  } catch (error) {
    next(error);
  }
});
/**
 * @swagger
 * /meal-plan-templates/{id}:
 *   delete:
 *     summary: Delete a meal plan template
 *     tags: [Nutrition & Meals]
 *     description: Deletes a specific meal plan template.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the meal plan template to delete.
 *     responses:
 *       204:
 *         description: Meal plan template deleted successfully.
 *       403:
 *         description: User does not have permission to delete this meal plan template.
 *       404:
 *         description: Meal plan template not found.
 */
router.delete('/:id', authenticate, async (req, res, next) => {
  try {
    const currentClientDate =
      typeof req.query.currentClientDate === 'string'
        ? req.query.currentClientDate
        : undefined;
    const deleted = await mealPlanTemplateService.deleteMealPlanTemplate(
      req.params.id,

      req.userId,
      currentClientDate
    );
    // The repository DELETE is RLS-scoped and returns the deleted row (or
    // undefined). A missing or not-owned id deletes nothing — return 404
    // instead of a misleading 204 that implies success.
    if (!deleted) {
      return res.status(404).json({ error: 'Meal plan template not found.' });
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /meal-plan-templates/{id}/duplicate:
 *   post:
 *     summary: Duplicate a meal plan template
 *     tags: [Nutrition & Meals]
 *     description: Clones an existing meal plan template and its assignments.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The ID of the meal plan template to duplicate.
 *     responses:
 *       201:
 *         description: The meal plan template was duplicated successfully.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/MealPlanTemplate'
 */
router.post('/:id/duplicate', authenticate, async (req, res, next) => {
  try {
    const { currentClientDate } = req.body || {};
    const newPlan = await mealPlanTemplateService.duplicateMealPlanTemplate(
      req.params.id,
      req.userId,
      currentClientDate
    );
    res.status(201).json(newPlan);
  } catch (error) {
    next(error);
  }
});

export default router;
