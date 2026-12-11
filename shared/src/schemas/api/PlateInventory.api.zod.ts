import { z } from 'zod';
import {
  BARS_MAX,
  BAR_KINDS,
  BAR_WEIGHT_MAX,
  barNameKey,
  isBuiltInEquipmentName,
  isValidPlateWeight,
  misusesPresetBarId,
  PLATE_DENOMINATIONS_MAX,
  PLATE_PAIRS_MAX,
  PLATE_WEIGHT_DECIMALS,
  PLATE_WEIGHT_MAX,
  PLATE_WEIGHT_MIN,
} from '../../utils/plateCalculator.ts';

export const plateUnitSchema = z.enum(['kg', 'lbs']);
export const barKindSchema = z.enum(BAR_KINDS);

const weightStep = `at most ${PLATE_WEIGHT_DECIMALS} decimals`;

const plateWeightSchema = z
  .number()
  .min(PLATE_WEIGHT_MIN)
  .max(PLATE_WEIGHT_MAX)
  .refine(isValidPlateWeight, { message: weightStep });

export const plateDenominationSchema = z.object({
  weight: plateWeightSchema,
  /** Pairs owned (one plate per side); 0 keeps the size listed but unused. */
  pairs: z.number().int().min(0).max(PLATE_PAIRS_MAX),
});

export const plateBarSchema = z.object({
  id: z.string().min(1).max(64),
  /** Typed by the person; null shows the translated label for `kind`. */
  name: z.string().trim().min(1).max(60).nullable(),
  kind: barKindSchema,
  weight: z
    .number()
    .min(0)
    .max(BAR_WEIGHT_MAX)
    .refine(isValidPlateWeight, { message: weightStep }),
});

/** Full replacement of a person's plate inventory. */
export const savePlateInventoryBodySchema = z
  .object({
    weight_unit: plateUnitSchema,
    bars: z.array(plateBarSchema).min(1).max(BARS_MAX),
    plates: z.array(plateDenominationSchema).max(PLATE_DENOMINATIONS_MAX),
    collars_enabled: z.boolean(),
    /** Weight of one collar, in `weight_unit`. */
    collar_weight: z
      .number()
      .min(0)
      .max(PLATE_WEIGHT_MAX)
      .refine(isValidPlateWeight, { message: weightStep }),
  })
  .superRefine((value, ctx) => {
    const weights = new Set<number>();
    value.plates.forEach((plate, index) => {
      if (weights.has(plate.weight)) {
        ctx.addIssue({
          code: 'custom',
          path: ['plates', index, 'weight'],
          message: 'Each plate weight can be listed once',
        });
      }
      weights.add(plate.weight);
    });
    const ids = new Set<string>();
    value.bars.forEach((bar, index) => {
      if (ids.has(bar.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['bars', index, 'id'],
          message: 'Bar ids must be unique',
        });
      }
      ids.add(bar.id);
      if (misusesPresetBarId(bar)) {
        ctx.addIssue({
          code: 'custom',
          path: ['bars', index, 'id'],
          message: 'preset- ids belong to the standard bars',
        });
      }
    });
    // Exercises name a bar in their equipment tags, so a name must point at
    // one bar.
    const names = new Set<string>();
    value.bars.forEach((bar, index) => {
      if (bar.name == null) return;
      // Exercises use built-in equipment names as generic tags.
      if (isBuiltInEquipmentName(bar.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['bars', index, 'name'],
          message: 'A bar cannot be named after built-in equipment',
        });
      }
      const key = barNameKey(bar.name);
      if (names.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['bars', index, 'name'],
          message: 'Bar names must be unique',
        });
      }
      names.add(key);
    });
  });
export type SavePlateInventoryBody = z.infer<
  typeof savePlateInventoryBodySchema
>;

/**
 * Whether a failed save body has a problem with a bar's name (a duplicate,
 * a built-in equipment name or one too long), so the editors can say so
 * instead of the general message.
 */
export function hasBarNameIssue(error: {
  issues: readonly { path: readonly PropertyKey[] }[];
}): boolean {
  return error.issues.some(
    (issue) => issue.path[0] === 'bars' && issue.path[2] === 'name'
  );
}

export const plateInventoryResponseSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  weight_unit: plateUnitSchema,
  bars: z.array(plateBarSchema),
  plates: z.array(plateDenominationSchema),
  collars_enabled: z.boolean(),
  collar_weight: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type PlateInventoryResponse = z.infer<
  typeof plateInventoryResponseSchema
>;

/**
 * A save's answer: the inventory, plus how many of the person's exercises had
 * a renamed bar's name updated in their equipment tags.
 */
export const savePlateInventoryResponseSchema =
  plateInventoryResponseSchema.extend({
    exercises_renamed: z.number().int().min(0),
  });
export type SavePlateInventoryResponse = z.infer<
  typeof savePlateInventoryResponseSchema
>;

/** `inventory` is null until the person saves one. */
export const getPlateInventoryResponseSchema = z.object({
  inventory: plateInventoryResponseSchema.nullable(),
});
export type GetPlateInventoryResponse = z.infer<
  typeof getPlateInventoryResponseSchema
>;
