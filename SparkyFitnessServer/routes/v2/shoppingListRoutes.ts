import express from 'express';
import {
  addMealToShoppingListBodySchema,
  addShoppingListItemsBodySchema,
  updateShoppingListItemBodySchema,
} from '@workspace/shared';
import requireSelfActor from '../../middleware/requireSelfMiddleware.js';
import {
  ShoppingListFullError,
  ShoppingListQuantityError,
  addShoppingItems,
  clearShoppingItems,
  deleteShoppingItem,
  listShoppingItems,
  updateShoppingItem,
} from '../../models/shoppingListRepository.js';
import {
  ShoppingListIngredientUnavailableError,
  ShoppingListMealNotFoundError,
  addMealToShoppingList,
} from '../../services/shoppingListService.js';

/**
 * The person's shopping list (one per person). Owner-only: a delegated
 * context is refused.
 */
const router = express.Router();

router.use(requireSelfActor);

function invalid(res: express.Response, details: unknown) {
  return res.status(400).json({ error: 'Invalid request body', details });
}

function tooLarge(res: express.Response) {
  return res.status(409).json({
    error: 'That amount is too large for the list.',
    code: 'QUANTITY_TOO_LARGE',
  });
}

function listFull(res: express.Response) {
  return res
    .status(409)
    .json({ error: 'The shopping list is full.', code: 'LIST_FULL' });
}

/**
 * @swagger
 * /v2/shopping-list:
 *   get:
 *     summary: Get the shopping list
 *     description: Every line, unticked first, each with the recipe it came from when that meal is still visible.
 *     tags: [Nutrition & Meals]
 *     responses:
 *       200:
 *         description: "{ items }"
 */
router.get('/', async (req, res, next) => {
  try {
    res.json({
      items: await listShoppingItems(req.userId, req.authenticatedUserId),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/shopping-list/items:
 *   post:
 *     summary: Add lines to the shopping list
 *     description: A line for the same food (or name) in the same unit adds its amount to an unticked line already there.
 *     tags: [Nutrition & Meals]
 *     responses:
 *       200:
 *         description: "The whole list after the add: { items }"
 *       400:
 *         description: Invalid body.
 *       409:
 *         description: The list would pass its limit (code LIST_FULL).
 *   delete:
 *     summary: Clear lines from the shopping list
 *     description: "checked=true clears the ticked lines; otherwise every line."
 *     tags: [Nutrition & Meals]
 *     parameters:
 *       - in: query
 *         name: checked
 *         schema: { type: boolean }
 *     responses:
 *       200:
 *         description: "{ deleted }"
 */
router.post('/items', async (req, res, next) => {
  try {
    const parsed = addShoppingListItemsBodySchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.format());
    res.json({
      items: await addShoppingItems(
        req.userId,
        parsed.data.items,
        req.authenticatedUserId
      ),
    });
  } catch (error) {
    if (error instanceof ShoppingListFullError) return listFull(res);
    if (error instanceof ShoppingListQuantityError) return tooLarge(res);
    next(error);
  }
});

router.delete('/items', async (req, res, next) => {
  try {
    const which = req.query.checked === 'true' ? 'checked' : 'all';
    res.json({
      deleted: await clearShoppingItems(
        req.userId,
        which,
        req.authenticatedUserId
      ),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @swagger
 * /v2/shopping-list/meals:
 *   post:
 *     summary: Add a recipe's ingredients to the shopping list
 *     description: Each ingredient of a saved meal the person can see, scaled to `servings` (default its yield), merged into the list.
 *     tags: [Nutrition & Meals]
 *     responses:
 *       200:
 *         description: "The whole list after the add: { items }"
 *       404:
 *         description: The meal is not visible (code MEAL_NOT_FOUND).
 *       409:
 *         description: The list would pass its limit (code LIST_FULL).
 */
router.post('/meals', async (req, res, next) => {
  try {
    const parsed = addMealToShoppingListBodySchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.format());
    res.json({
      items: await addMealToShoppingList(
        req.userId,
        parsed.data.meal_id,
        parsed.data.servings,
        req.authenticatedUserId
      ),
    });
  } catch (error) {
    if (error instanceof ShoppingListFullError) return listFull(res);
    if (error instanceof ShoppingListQuantityError) return tooLarge(res);
    if (error instanceof ShoppingListIngredientUnavailableError) {
      return res.status(422).json({
        error: 'An ingredient of this recipe is not readable.',
        code: 'INGREDIENT_UNAVAILABLE',
      });
    }
    if (error instanceof ShoppingListMealNotFoundError) {
      return res
        .status(404)
        .json({ error: 'Meal not found.', code: 'MEAL_NOT_FOUND' });
    }
    next(error);
  }
});

/**
 * @swagger
 * /v2/shopping-list/items/{id}:
 *   patch:
 *     summary: Change a shopping list line
 *     description: Only fields sent change; null clears the amount or unit. Tick or untick with `checked`.
 *     tags: [Nutrition & Meals]
 *     responses:
 *       200:
 *         description: The line.
 *       404:
 *         description: No such line (code ITEM_NOT_FOUND).
 *   delete:
 *     summary: Delete a shopping list line
 *     tags: [Nutrition & Meals]
 *     responses:
 *       204:
 *         description: Deleted.
 *       404:
 *         description: No such line (code ITEM_NOT_FOUND).
 */
router.patch('/items/:id', async (req, res, next) => {
  try {
    const parsed = updateShoppingListItemBodySchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.format());
    const item = await updateShoppingItem(
      req.userId,
      req.params.id,
      parsed.data,
      req.authenticatedUserId
    );
    if (!item) {
      return res
        .status(404)
        .json({ error: 'Item not found.', code: 'ITEM_NOT_FOUND' });
    }
    res.json(item);
  } catch (error) {
    next(error);
  }
});

router.delete('/items/:id', async (req, res, next) => {
  try {
    const deleted = await deleteShoppingItem(
      req.userId,
      req.params.id,
      req.authenticatedUserId
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ error: 'Item not found.', code: 'ITEM_NOT_FOUND' });
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
