import { z } from 'zod';

/**
 * Looking up a picture on Open Food Facts for a saved food that has none
 * (#3287). Nothing is saved by the lookup: the app shows the picture and,
 * when the person accepts it, sets it as the food's photo with the ordinary
 * food update, which copies it to the server's own storage.
 *
 * - `found`: Open Food Facts has a picture for the food's barcode.
 * - `not_found`: the product is not on Open Food Facts, or has no picture.
 * - `no_barcode`: the food has no barcode (or Open Food Facts id) to look up.
 * - `has_photo`: the food already has a picture; nothing was looked up.
 * - `unavailable`: no Open Food Facts source is switched on, or Open Food
 *   Facts did not answer.
 */
export const FOOD_PHOTO_LOOKUP_STATUSES = [
  'found',
  'not_found',
  'no_barcode',
  'has_photo',
  'unavailable',
] as const;

export type FoodPhotoLookupStatus = (typeof FOOD_PHOTO_LOOKUP_STATUSES)[number];

export const foodPhotoLookupResponseSchema = z.object({
  status: z.enum(FOOD_PHOTO_LOOKUP_STATUSES),
  /** The picture's address on Open Food Facts; set only for `found`. */
  image_url: z.string().url().nullable(),
});

export type FoodPhotoLookupResponse = z.infer<
  typeof foodPhotoLookupResponseSchema
>;
