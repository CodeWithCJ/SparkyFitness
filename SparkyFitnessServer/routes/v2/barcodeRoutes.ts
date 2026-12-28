import express, { type RequestHandler } from 'express';
import { barcodeAlternativesResponseSchema } from '@workspace/shared';
import {
  INVALID_BARCODE_MESSAGE,
  parseBarcodeParam,
} from '../../utils/barcodeParam.js';
import { getBarcodeAlternatives } from '../../services/barcodeLookupService.js';
import { enrichWithCustomNutrients } from '../../services/foodProviderDetailService.js';
import { createUserRateLimiter } from '../../utils/userRateLimiter.js';

const router = express.Router();
const barcodeAlternativesRateLimiter = createUserRateLimiter(60, 60_000);
const alternatives: RequestHandler<{ barcode: string }> = async (
  req,
  res,
  next
) => {
  const retryAfter = barcodeAlternativesRateLimiter.hit(
    req.authenticatedUserId ?? req.userId
  );
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res
      .status(429)
      .json({ error: 'Too many barcode lookups. Please try again shortly.' });
    return;
  }
  const barcode = parseBarcodeParam(req.params.barcode);
  if (!barcode) {
    res.status(400).json({ error: INVALID_BARCODE_MESSAGE });
    return;
  }
  try {
    const result = await getBarcodeAlternatives(
      barcode.barcode,
      req.userId,
      req.authenticatedUserId ?? req.userId
    );
    const foods = result.results.flatMap((candidate) =>
      candidate.food ? [candidate.food] : []
    );
    if (foods.length) await enrichWithCustomNutrients(req.userId, foods);
    res.json(barcodeAlternativesResponseSchema.parse(result));
  } catch (error) {
    next(error);
  }
};
/**
 * @openapi
 * /v2/foods/barcode/{barcode}/alternatives:
 *   get:
 *     summary: Compare barcode matches without importing or changing foods.
 *     tags: [Foods]
 *     responses:
 *       '200':
 *         description: Local and accessible provider results with independent source states.
 *       '400':
 *         description: Invalid barcode format.
 */
router.get('/barcode/:barcode/alternatives', alternatives);
export default router;
